"""Build the 3D athlete: shape a body, dress it, bend it into a batting stance, and write src/core/figure/athlete.data.ts.

  python -X utf8 tools/make_athlete.py        (needs: pip install numpy scipy; takes a minute or two)

The body with its hands and face and its shares of the bones come from MakeHuman, pinned to one commit and fetched into the temp folder
the first time. These files are CC0 1.0, as each says in its header; fetch() refuses one that does not. No code of MakeHuman is used.

  3dobjs/base.obj              Copyright (C) 2020 Data Collection AB, Joel Palmius, Jonas Hauquier
  rigs/default_weights.mhw     (c) 2021 Data Collection AB, Joel Palmius, Jonas Hauquier
  targets/, those in TARGETS   Original copyright (C) 2014 Manuel Bastioni, transferred in 2016,
                               Copyright (C) 2020 Data Collection AB, Joel Palmius, Jonas Hauquier

Clothes, helmet, belt and shoes are made here: grids of cloth that fall onto the body in a small simulation while it bends into
the stance, and shapes from formulas. Everything is the left half, in metres, y up, x to the left hand, z to the front.
"""
import base64
import heapq
import json
import pathlib
import tempfile
import urllib.request

import numpy as np
from scipy.interpolate import CubicSpline, LinearNDInterpolator, PchipInterpolator
from scipy.ndimage import gaussian_filter1d
from scipy.sparse import csr_matrix, identity
from scipy.sparse.csgraph import connected_components
from scipy.sparse.linalg import spsolve
from scipy.spatial import ConvexHull, cKDTree
from scipy.spatial.transform import Rotation

ROOT = pathlib.Path(__file__).resolve().parent.parent
COMMIT = "a8bc2d54ff0ac92e78ff71431b1023eda42bf482"
CACHE = pathlib.Path(tempfile.gettempdir()) / "make_athlete" / COMMIT
SOURCE = f"https://raw.githubusercontent.com/makehumancommunity/makehuman/{COMMIT}/makehuman/data/"
TARGETS = {
    "macrodetails/african-male-young": 1 / 3, "macrodetails/asian-male-young": 1 / 3, "macrodetails/caucasian-male-young": 1 / 3,
    "macrodetails/universal-male-young-maxmuscle-averageweight": 0.5, "macrodetails/universal-male-young-maxmuscle-minweight": 0.15,
    "macrodetails/universal-male-young-averagemuscle-averageweight": 0.35,
    "macrodetails/height/male-young-maxmuscle-averageweight-maxheight": 0.3,
    "macrodetails/proportions/male-young-maxmuscle-averageweight-idealproportions": 0.8,
    # Closed lids and lips: the calm face of a shop mannequin, no staring eyes.
    **{f"expression/units/{who}/{what}": share / 3 for who in ("african", "asian", "caucasian") for what, share in (("eye-left-closure", 1), ("mouth-compression", 0.5), ("mouth-corner-puller", 0.12))},
    "chin/chin-prominent-incr": 0.25, "chin/chin-width-incr": 0.35, "neck/neck-scale-horiz-incr": 0.3,
}

# Triangles of a hand in a batting glove, of a bare one, of the skin around an ear and in the nape.
FIST, BARE, EAR = 608, 1060, 440
# Metres for one percent of the standing height. Everything is built for an athlete 1.8 m tall.
S = 0.018
HIP, THIGH, SHIN, ANKLE, TRUNK, SHOULDER, UPPER, FORE, PALM, SKULL = (S * v for v in (6.5, 24.5, 24.6, 3.9, 28.8, 11.5, 18.6, 14.6, 4, 11))
HEAD = ANKLE + SHIN + THIGH + TRUNK + SKULL
# Corners, triangles and bytes that the page can take.
MOST = 11000, 21000, 345 * 1024
# Who shows a part: everybody, who bats, who is in the field, and of the latter only the first side or only the second.
ALL, BATTER, FIELDER, FIRST, SECOND = range(5)
PARTS = ["trunk", "head", "clavicle", "upper", "fore", "hand", "thigh", "shin", "foot"]


def fetch(path: str) -> str:
    file = CACHE / path.replace("/", "_")
    if not file.exists():
        CACHE.mkdir(parents=True, exist_ok=True)
        file.write_bytes(urllib.request.urlopen(SOURCE + path, timeout=120).read())
    text = file.read_text("utf8")
    assert "CC0" in text, f"{path} is not free to use"
    return text


def unit(v):
    return v / np.maximum(1e-12, np.linalg.norm(v, axis=-1, keepdims=True))


def human():
    """MakeHuman's base mesh with the targets: corners, quads, the group of each quad."""
    at, quads, groups, group = [], [], [], ""
    for line in fetch("3dobjs/base.obj").splitlines():
        if line.startswith("v "):
            at.append([float(v) for v in line.split()[1:4]])
        elif line.startswith("g "):
            group = line[2:]
        elif line.startswith("f "):
            quads.append([int(v.split("/")[0]) - 1 for v in line.split()[1:5]])
            groups.append(group)
    at = np.array(at)
    for path, share in TARGETS.items():
        for line in fetch(f"targets/{path}.target").splitlines():
            if line and line[0] != "#":
                n, *move = line.split()
                at[int(n)] += share * np.array([float(v) for v in move])
    return at, np.array(quads), np.array(groups)


def shares(count: int):
    """How much each part of the left half moves each corner, from MakeHuman's own weights."""
    part = lambda name: ("clavicle" if name.startswith(("clavicle", "shoulder")) else "upper" if name.startswith("upperarm") else "fore" if name.startswith("lowerarm")
                         else "hand" if name.startswith(("wrist", "finger", "metacarpal")) else "thigh" if name.startswith("upperleg") else "shin" if name.startswith("lowerleg")
                         else "foot" if name.startswith(("foot", "toe")) else "trunk" if name.startswith(("root", "pelvis", "spine", "breast")) else "head")
    out = np.zeros((count, len(PARTS)))
    for name, rows in json.loads(fetch("rigs/default_weights.mhw"))["weights"].items():
        if not name.endswith(".R"):
            for n, w in rows:
                if n < count:
                    out[n, PARTS.index(part(name))] += w
    return out / np.maximum(1e-9, out.sum(1, keepdims=True))


def turn(a, b):
    """The shortest rotation from the direction a to the direction b."""
    a, b = unit(np.asarray(a, float)), unit(np.asarray(b, float))
    v = np.cross(a, b)
    k = np.array([[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]])
    return np.eye(3) + k + k @ k / (1 + a @ b)


def body():
    """The left half of the body in metres, arms and legs apart as MakeHuman has them, with the bones as long as motion.ts has them."""
    at, quads, groups = human()
    joint = {g[8:]: at[np.unique(quads[groups == g])].mean(0) for g in np.unique(groups) if g.startswith("joint-l-")}
    joint["eye"] = at[np.unique(quads[groups == "helper-l-eye"])].mean(0)
    quads = quads[groups == "body"]
    at = at[:quads.max() + 1]
    weight = shares(len(at))
    scale = 1.8 / np.ptp(at[:, 1])
    floor = at[:, 1].min()
    move = lambda p: (p - [0, floor, 0]) * scale
    at, joint = move(at), {k: move(v) for k, v in joint.items()}
    hip, knee, ankle, shoulder, elbow, wrist = (joint[k] for k in ("upper-leg", "knee", "ankle", "shoulder", "elbow", "hand"))
    y0, y1 = ANKLE + SHIN + THIGH, ANKLE + SHIN + THIGH + TRUNK
    ears = at[(weight[:, 1] > 0.9) & (at[:, 0] > 0.075)].mean(0) * [0, 1, 1]

    def trunk(p):
        """Hips and shoulders to their places, everything between in proportion."""
        q = np.clip((p[..., 1] - hip[1]) / (shoulder[1] - hip[1]), -0.2, 1.2)
        wide = HIP / hip[0] + (SHOULDER / shoulder[0] - HIP / hip[0]) * np.clip(q, 0, 1)
        # A broad back over a slim waist.
        wide = wide * (1 + 0.11 * np.exp(-((q - 0.74) / 0.17) ** 2) - 0.10 * np.exp(-((q - 0.27) / 0.17) ** 2))
        return np.stack([p[..., 0] * wide, y0 + (p[..., 1] - hip[1]) * TRUNK / (shoulder[1] - hip[1]), p[..., 2] - hip[2] + (hip[2] - shoulder[2]) * np.clip(q, 0, 1)], -1)

    def bone(a, b, start, size):
        """A part keeps its direction and is stretched to its length."""
        along = unit(b - a)
        m = np.eye(3) + (size / np.linalg.norm(b - a) - 1) * np.outer(along, along)
        return (lambda p: start + (p - a) @ m.T), start + along * size

    out = {"trunk": trunk, "clavicle": trunk, "head": lambda p: p - ears + [0, y1 + SKULL, 0]}
    rest = {"hip": np.array([HIP, y0, 0]), "shoulder": np.array([SHOULDER, y1, 0])}
    out["thigh"], rest["knee"] = bone(hip, knee, rest["hip"], THIGH)
    out["shin"], rest["ankle"] = bone(knee, ankle, rest["knee"], SHIN)
    out["upper"], rest["elbow"] = bone(shoulder, elbow, rest["shoulder"], UPPER)
    out["fore"], rest["wrist"] = bone(elbow, wrist, rest["elbow"], FORE)
    out["foot"] = lambda p: p - ankle + rest["ankle"]
    out["hand"] = lambda p: p - wrist + rest["wrist"]
    fitted = sum(weight[:, [i]] * out[name](at) for i, name in enumerate(PARTS))
    keep = (at[quads, 0] > -1e-4).all(1)
    rest["eye"] = out["head"](joint["eye"])
    return fitted, quads[keep], weight, rest


# The stance the clothes are draped in, halfway between all that a swing does: directions of the bones, where the knee and the elbow point.
KNEE, ELBOW = np.array([0.4, 0, 1.0]), np.array([0.65, -0.75, -0.1])
DOWN = {"thigh": unit(np.array([0.25, -0.87, 0.42])), "upper": unit(np.array([0.2, -0.55, 0.81]))}


def fold(along, pole, degrees):
    """The bone after a joint that is bent by so much and points to the pole."""
    a = np.radians(degrees)
    return unit(np.cos(a) * along - np.sin(a) * unit(pole - along * (pole @ along)))


DOWN["shin"], DOWN["fore"] = fold(DOWN["thigh"], KNEE, 45), fold(DOWN["upper"], ELBOW, 80)


def stance(rest, share=1.0):
    """The joints on the way from the pose of MakeHuman (0) to the stance (1), and the 3x4 matrix of each part."""
    joints, mats = dict(rest), {}
    ways = {"thigh": ("hip", "knee", THIGH), "shin": ("knee", "ankle", SHIN), "upper": ("shoulder", "elbow", UPPER), "fore": ("elbow", "wrist", FORE)}
    for name, (a, b, size) in ways.items():
        was = unit(rest[b] - rest[a])
        now = unit(was + (DOWN[name] - was) * share)
        m = turn(was, now)
        mats[name] = np.c_[m, joints[a] - m @ rest[a]]
        joints[b] = joints[a] + now * size
    still = np.c_[np.eye(3), np.zeros(3)]
    toes = share * np.arctan2(KNEE[0], KNEE[2]) * 0.8
    spin = np.array([[np.cos(toes), 0, np.sin(toes)], [0, 1, 0], [-np.sin(toes), 0, np.cos(toes)]])
    mats["foot"] = np.c_[spin, joints["ankle"] - spin @ rest["ankle"]]
    m = mats["fore"][:, :3]
    mats["hand"] = np.c_[m, joints["wrist"] - m @ rest["wrist"]]
    half = turn(np.array([1, 0, 0]), unit(np.array([1, 0, 0.12 * share])))
    base = np.array([0.03, rest["shoulder"][1], 0.03])
    mats["clavicle"] = np.c_[half, base - half @ base]
    return joints, np.stack([mats.get(name, still) for name in PARTS])


def bent(at, weight, mats):
    return np.einsum("vp,pij,vj->vi", weight, mats[:, :, :3], at) + weight @ mats[:, :, 3]


def corner_normals(at, quads):
    out = np.zeros_like(at)
    wide = np.cross(at[quads[:, 2]] - at[quads[:, 0]], at[quads[:, -1]] - at[quads[:, 1]])
    for k in range(quads.shape[1]):
        np.add.at(out, quads[:, k], wide)
    return unit(out)


def dense(quads):
    """Rows of four corners whose means cover the surface four times as finely: corners, middles of the edges, middles of the quads."""
    edges = np.unique(np.sort(np.concatenate([quads[:, [i, (i + 1) % 4]] for i in range(4)]), 1), axis=0)
    corners = np.unique(quads)
    return np.concatenate([np.repeat(corners[:, None], 4, 1), edges[:, [0, 1, 0, 1]], quads])


def outline(points, ease, steps=720):
    """Convex outline around points on a plane, that much wider, as a closed ring that starts at the second axis and turns to the first."""
    hull = points[ConvexHull(points).vertices]
    middle = (hull.min(0) + hull.max(0)) / 2
    w = np.linspace(0, 2 * np.pi, steps, endpoint=False)
    out = np.stack([np.sin(w), np.cos(w)], 1)
    # The support of the hull in every direction, moved out by the ease, gives the wider outline without its corners.
    far = (out @ (hull - middle).T).max(1) + ease
    slope = (np.roll(far, -1) - np.roll(far, 1)) / (2 * w[1])
    return middle + far[:, None] * out + slope[:, None] * np.stack([np.cos(w), -np.sin(w)], 1)


def along(line, shares):
    """Points on a line at those shares of its length."""
    way = np.r_[0, np.cumsum(np.linalg.norm(np.diff(line, axis=0), axis=1))]
    return np.stack([np.interp(np.asarray(shares) * way[-1], way, line[:, k]) for k in range(line.shape[1])], 1)


def level(points, y, ease, thick=0.014, whole=False):
    """The outline of a body at one height. The left half of a trunk is completed first."""
    slab = points[np.abs(points[:, 1] - y) < thick][:, [0, 2]]
    return outline(np.concatenate([slab, slab * [-1, 1]]) if whole else slab, ease)


def relax(at, quads, fixed, times):
    """Evens a sheet out: every corner moves to the middle of its neighbours, on the middle of the body and at the fixed ones only along."""
    pairs = np.concatenate([quads[:, [i, (i + 1) % 4]] for i in range(4)])
    pairs = np.concatenate([pairs, pairs[:, ::-1]])
    link = csr_matrix((np.ones(len(pairs)), (pairs[:, 0], pairs[:, 1])), (len(at), len(at)))
    link = link.multiply(1 / np.maximum(1, np.asarray(link.sum(1)))).tocsr()
    out, middle = at.copy(), np.abs(at[:, 0]) < 1e-6
    for _ in range(times):
        out = 0.5 * out + 0.5 * (link @ out)
        out[fixed] = at[fixed]
        out[middle, 0] = 0
    return out


WAIST, CROTCH, HEM = 1.075, 0.862, 0.172


def trousers(points, parts, fine=2):
    """The left half as a grid: half rings around the hips, whole rings around the leg. Its corners, its quads and which row and column each has."""
    H, K, hips, legs = 24 * fine, 6 * fine, 8 * fine + 1, 29 * fine
    N = H + K
    trunk, leg = points[parts[:, [0, 6]].sum(1) > 0.5], points[(parts[:, [6, 7]].sum(1) > 0.3) & (points[:, 0] > 0.004)]
    top, split = CROTCH + 0.05, CROTCH - 0.05
    ys = np.linspace(WAIST, top, hips)
    rings = np.array([along(level(trunk, y, np.interp(y, [top, WAIST - 0.08, WAIST], [0.027, 0.016, 0.006]), whole=True)[:361], np.linspace(0, 1, H + 1)) for y in ys])
    rings = gaussian_filter1d(rings, fine, 0, mode="nearest")
    hip = np.stack([rings[..., 0], np.repeat(ys[:, None], H + 1, 1), rings[..., 1]], -1)
    front, back, v = hip[-1, 0], hip[-1, -1], np.linspace(0, 1, K + 1)[1:-1]
    # Between the legs the seam goes down and up again on the middle of the body.
    seam = np.stack([0 * v, top - (top - CROTCH + 0.012) * np.sin(np.pi * v) ** 0.6, back[2] + (front[2] - back[2]) * (1 - np.cos(np.pi * v)) / 2], 1)
    first = np.concatenate([hip[-1], seam])
    ys, rings = np.linspace(top, HEM, legs + 1)[1:], []
    for y in ys:
        ring = level(leg, np.clip(y, 0.09, split), np.interp(y, [HEM, 0.3, 0.45, 0.62, 0.8], [0.017, 0.015, 0.015, 0.019, 0.023]), 0.02)
        # The ring starts where the inside of the leg turns to the front.
        way = np.roll(ring, -int(round(720 * (0.75 + K / N / 2))), 0)
        rings.append(along(np.r_[way, way[:1]], np.arange(N) / N))
    rings = gaussian_filter1d(np.array(rings), 2 * fine, 0, mode="nearest")
    tube = np.stack([np.maximum(rings[..., 0], 0.002), np.repeat(ys[:, None], N, 1), rings[..., 1]], -1)
    share = np.clip((top - ys) / (top - split), 0, 1)[:, None, None]
    tube = np.where(share < 1, first + (tube - first) * share, tube)
    row = np.concatenate([np.repeat(np.arange(hips), H + 1), np.full(K - 1, hips - 1), np.repeat(np.arange(legs) + hips, N)])
    column = np.concatenate([np.tile(np.arange(H + 1), hips), np.arange(H + 1, N), np.tile(np.arange(N), legs)])
    size = hips * (H + 1)
    quads = [[r * (H + 1) + c, (r + 1) * (H + 1) + c, (r + 1) * (H + 1) + c + 1, r * (H + 1) + c + 1] for r in range(hips - 1) for c in range(H)]
    loops = [[size - H - 1 + c for c in range(H + 1)] + [size + i for i in range(K - 1)]] + [[size + K - 1 + r * N + c for c in range(N)] for r in range(legs)]
    quads += [[a[c], b[c], b[(c + 1) % N], a[(c + 1) % N]] for a, b in zip(loops, loops[1:]) for c in range(N)]
    at, quads = np.concatenate([hip.reshape(-1, 3), seam, tube.reshape(-1, 3)]), np.array(quads)
    return relax(at, quads, (row == 0) | (row == row.max()), 6 * fine ** 2), quads, row, column


def creases(at, normal, spots, folds):
    """Presses soft folds into a sheet. `spots` says where each corner lies on the flat cloth, in centimetres; a fold runs from one point to another there,
    so many millimetres high and so many centimetres wide, highest at a third of its way, with a shallow valley on both sides."""
    out = np.zeros(len(at))
    for x0, y0, x1, y1, high, wide in folds:
        a, way = np.array([x0, y0]), np.array([x1 - x0, y1 - y0])
        size = np.linalg.norm(way)
        q = np.clip((spots - a) @ way / size ** 2, -0.3, 1.3)
        # A slight bow makes it look less drawn.
        off = ((spots - a) @ np.array([-way[1], way[0]]) / size + 0.07 * size * np.sin(np.pi * q)) / wide
        out += 0.001 * high * (np.exp(-off ** 2) - 0.45 * np.exp(-((np.abs(off) - 1.7) / 0.9) ** 2)) * np.clip(np.interp(q, [-0.2, 0.05, 0.33, 1.15], [0, 0.7, 1, 0]), 0, 1) * np.exp(-np.maximum(0, np.abs(((spots - a) @ way) / size ** 2 - 0.5) - 0.65) * 20)
    return at + normal * out[:, None] * np.where(np.abs(at[:, :1]) < 1e-6, [0, 1, 1], 1)


# On the jersey y runs up from the belt: uneven gathers where it is tucked in, and what the arms pull from the armpit.
JERSEY_FOLDS = [
    (4.5, 0.5, 3.2, 9, 6.5, 1.8), (9.5, 0.5, 12, 14, 7.5, 2.0), (14.8, 0.5, 15, 8, 6, 1.8), (19.5, 0.5, 23, 14, 7, 2.0), (25, 0.5, 25, 8, 6, 1.8), (29.5, 0.5, 27.5, 13, 7, 2.0),
    (34.5, 0.5, 36.5, 9, 6, 1.9), (39, 0.5, 37.5, 15, 7.5, 2.0), (44, 0.5, 45.5, 9, 6, 1.9),
    (21.5, 20, 9, 7, 5.5, 2.8), (20, 24, 5, 16, 5, 2.8), (26, 20, 40, 8, 5.5, 3.0), (27, 25, 43, 19, 4.5, 3.0),
]
# From where to where, how high in millimetres, how wide in centimetres. On the trousers x runs from the front around the outside to the back, y down from the belt.
TROUSER_FOLDS = [
    (1.5, 20, 13, 9, 6.8, 2.4), (2, 23.5, 17, 18, 7.6, 2.6), (1, 27, 16, 29, 6.8, 2.7), (-1, 30, 10, 43, 6, 2.7),
    (21, 6, 27, 20, 5.1, 2.8), (21, 15, 7, 45, 5.5, 3.2), (29, 24, 15, 54, 5.1, 3.2),
    (49, 23, 35, 28, 6.8, 2.6), (50, 29, 36, 37, 6, 2.7), (47, 20, 37, 12, 4.2, 2.8),
    # Behind the knee it bunches, and from there long folds run down to the front of the ankle.
    (49, 53, 33, 50, 6, 2.4), (47, 56, 12, 84, 6.5, 3), (45, 65, 19, 93, 5.5, 2.8), (55, 57, 61, 86, 5.5, 2.8), (54, 61, 41, 63, 4.5, 2.4),
]


def hem(x, keys, joints, foot, rows=13):
    """The end of a trouser leg: a loose, slightly wavy tube around the ankle that covers the collar of the shoe."""
    row = keys[0]
    ring = [np.flatnonzero(row == row.max() - i) for i in range(rows + 1)]
    shin, ahead = unit(joints["knee"] - joints["ankle"]), foot[:, 2]
    up = unit(shin + 0.6 * foot[:, 1])
    ahead = unit(ahead - up * (ahead @ up))
    side = np.cross(up, ahead)
    middle = joints["ankle"] - 0.012 * ahead
    top = x[ring[-1]] - middle
    angle = np.unwrap(np.arctan2(top @ side, top @ ahead))
    # The columns even out toward the edge, but the one with the stripe runs straight down.
    even_ = angle[0] + np.arange(len(angle)) / len(angle) * np.sign(angle[-1] - angle[0]) * 2 * np.pi
    even_ += (angle - even_)[24]
    low = 0.004 + 0.012 * np.cos(even_) + 0.004 * np.cos(2 * even_)
    out = x.copy()
    for i in range(rows):
        q = i / rows
        w = even_ + (angle - even_) * q
        high = low + (top @ up - low) * q
        # It widens a little toward the edge, and a few soft waves run down to it.
        wave = 1 + (0.035 * np.sin(3 * w + 0.7) + 0.022 * np.sin(5 * w + 2.1 + 3 * q)) * (1 - 0.4 * q)
        tube_ = middle + up * high[:, None] + ((0.047 * np.sin(w))[:, None] * side + (0.066 * np.cos(w))[:, None] * ahead) * (wave * (1 + 0.05 * np.sin(np.pi * min(1, 2.2 * q))))[:, None]
        # Higher up it goes over into the leg as it fell.
        k = ease(1 - q)
        out[ring[i]] = x[ring[i]] + (tube_ - x[ring[i]]) * k
    # Along the leg nothing breaks where the two meet.
    last = np.array([np.flatnonzero(row == r) for r in range(row.max() - 19, row.max() + 1)])
    soft = np.interp(np.arange(20), [0, 7, 15, 19], [0, 1, 1, 0])[:, None, None]
    out[last] += (gaussian_filter1d(out[last], 2, 0, mode="nearest") - out[last]) * soft
    return out


ARMPIT, SLEEVE = 1.3, 0.74
# Rows of the jersey from the armpit to the top of the shoulder: as many as are simulated, as many as are delivered, and which of the simulated ones those are.
YOKE, ROWS = 18, 11
yoke = lambda r: YOKE * (1.45 * r / ROWS - 0.45 * (r / ROWS) ** 2)


def jersey(points, normals, parts, rest, fine=2, high=YOKE):
    """The left half: half rings up to the armpit, a front and a back that meet on the shoulder, and a sleeve in the hole between them."""
    neck, seam, under, low, arm = (n * fine for n in (4, 7, 3, 13, 11))
    side, C = neck + seam, 2 * (neck + seam + under)
    trunk = points[parts[:, [0, 2]].sum(1) > 0.5]
    ys = np.linspace(WAIST + 0.014, ARMPIT, low + 1)
    rings = np.array([along(level(trunk, y, np.interp(y, [WAIST, WAIST + 0.07, ARMPIT], [0.013, 0.014, 0.013]), 0.02, whole=True)[:361], np.linspace(0, 1, C + 1)) for y in ys])
    rings = gaussian_filter1d(rings, fine, 0, mode="nearest")
    lower = np.stack([rings[..., 0], np.repeat(ys[:, None], C + 1, 1), rings[..., 1]], -1)
    near = parts[:, [0, 1, 2, 3]].sum(1) > 0.9

    def panel(columns, facing):
        """A sheet seen from the front, from the ring at the armpit up to the neckline and the shoulder, laid on the body."""
        bottom = lower[-1, columns, :2]
        u, v = np.linspace(0, 1, neck + 1), np.linspace(0, 1, seam + 1)[1:]
        corner, tip = np.array([0.082, 1.557]), np.array([0.205, 1.503])
        # The neckline is one smooth loop around the neck, lower in front.
        w = u * np.pi / 2 if facing > 0 else np.pi - u * np.pi / 2
        oval = np.stack([corner[0] * np.sin(w), 1.537 - 0.043 * np.cos(w) - 0.020 * np.cos(2 * w), 0.0005 + 0.083 * np.cos(w) + 0.0105 * np.cos(2 * w)], 1)
        top = np.concatenate([oval[:, :2], corner + v[:, None] * (tip - corner)])
        r = np.linspace(0, 1, high + 1)[:, None, None]
        flat = bottom + (top - bottom) * r
        flat[..., 0] -= 0.018 * np.sin(np.pi * r[..., 0]) * np.linspace(0, 1, side + 1) ** 3
        pick = near & (normals[:, 2] * facing > 0.02)
        far, n = cKDTree(points[pick][:, :2]).query(flat, 10)
        share = 1 / (far + 0.004) ** 2
        share /= share.sum(-1, keepdims=True)
        out = np.concatenate([flat, np.einsum("rck,rck->rc", share, points[pick][n][..., 2])[..., None]], -1)
        out += 0.012 * np.einsum("rck,rckj->rcj", share, normals[pick][n])
        out[:, 0, 0] = 0
        out[-1, :neck + 1] = oval
        return lower[-1, columns] + (out - lower[-1, columns]) * np.stack([r[..., 0] * 0 + 1, r[..., 0] * 0 + 1, np.minimum(1, 2.5 * r[..., 0])], -1)

    front, back = panel(np.arange(side + 1), 1), panel(np.arange(C, C - side - 1, -1), -1)
    front[-1, neck:] = back[-1, neck:] = (front[-1, neck:] + back[-1, neck:]) / 2
    at, ids = [lower.reshape(-1, 3)], {}
    grid = lambda part, r, c: ids[(part, r, c)]
    for r in range(low + 1):
        for c in range(C + 1):
            ids["low", r, c] = r * (C + 1) + c
    count = len(ids)
    for name, sheet in (("front", front), ("back", back)):
        for c in range(side + 1):
            ids[name, 0, c] = ids["low", low, c if name == "front" else C - c]
            for r in range(1, high + 1):
                if name == "back" and r == high and c >= neck:
                    ids[name, r, c] = ids["front", r, c]
                    continue
                ids[name, r, c] = count
                at.append(sheet[r, [c]])
                count += 1
    quads = [[grid("low", r, c), grid("low", r, c + 1), grid("low", r + 1, c + 1), grid("low", r + 1, c)] for r in range(low) for c in range(C)]
    quads += [[grid("front", r, c), grid("front", r, c + 1), grid("front", r + 1, c + 1), grid("front", r + 1, c)] for r in range(high) for c in range(side)]
    quads += [[grid("back", r, c), grid("back", r + 1, c), grid("back", r + 1, c + 1), grid("back", r, c + 1)] for r in range(high) for c in range(side)]
    # The sleeve starts on top of the shoulder and turns to the front.
    loop = [grid("front", r, side) for r in range(high, 0, -1)] + [grid("low", low, c) for c in range(side, C - side + 1)] + [grid("back", r, side) for r in range(1, high)]
    N, hole = len(loop), np.concatenate(at)[loop]
    axis = unit(rest["elbow"] - rest["shoulder"])
    up = unit(np.array([0, 1, 0]) - axis * axis[1])
    ahead = np.cross(axis, up)
    limb = points[parts[:, [3, 4]].sum(1) > 0.6] - rest["shoulder"]
    limb = np.stack([limb @ ahead, limb @ axis, limb @ up], 1)
    ahead_first = 1 if ahead[2] > 0 else -1
    ways, tubes = np.linspace(0.5, SLEEVE, 8) * UPPER, []
    for s in ways:
        ring = level(limb, s, np.interp(s / UPPER, [0.5, SLEEVE], [0.018, 0.023]), 0.02)
        ring = along(np.r_[ring, ring[:1]], np.arange(N) / N * ahead_first % 1)
        tubes.append(rest["shoulder"] + ring[:, [0]] * ahead + s * axis + ring[:, [1]] * up)
    tubes = gaussian_filter1d(np.array(tubes), 2, 0, mode="nearest")
    share = np.linspace(0, 1, arm + 1)[1:]
    key = np.concatenate([hole[None], tubes])
    place = np.r_[0, (ways - ways[0]) / (ways[-1] - ways[0]) * 0.5 + 0.5]
    sleeve = np.array([[[np.interp(q, place, key[:, c, k]) for k in range(3)] for c in range(N)] for q in share])
    start = count
    loops = [loop] + [[start + r * N + c for c in range(N)] for r in range(arm)]
    quads += [[a[c], a[(c + 1) % N], b[(c + 1) % N], b[c]] for a, b in zip(loops, loops[1:]) for c in range(N)]
    at = np.concatenate(at + [sleeve.reshape(-1, 3)])
    row, column, part = np.zeros(len(at), int), np.zeros(len(at), int), np.zeros(len(at), int)
    for (name, r, c), i in ids.items():
        row[i], column[i], part[i] = (r, c, 0) if name == "low" else (r + low, c, 1) if name == "front" and part[i] == 0 and r else (row[i], column[i], part[i]) if name == "front" or r == 0 or (r == high and c >= neck) else (r + low, C - c, 2)
    row[start:], column[start:], part[start:] = np.repeat(np.arange(arm) + 1, N), np.tile(np.arange(N), arm), 3
    quads = np.array(quads)
    fixed = (row == 0) & (part == 0) | (part == 3) & (row == arm) | (part > 0) & (part < 3) & (row == low + high) & (np.minimum(column, C - column) <= neck)
    return relax(at, quads, fixed, 5 * fine), quads, row, column, part


def groups_of(pairs):
    """Splits pairs of corners into groups in which no corner comes twice, so that a whole group can be moved at once."""
    color, taken = np.empty(len(pairs), int), {}
    for i, (a, b) in enumerate(pairs.tolist()):
        full = taken.setdefault(a, 0) | taken.setdefault(b, 0)
        c = (~full & (full + 1)).bit_length() - 1
        color[i] = c
        taken[a] |= 1 << c
        taken[b] |= 1 << c
    return [np.flatnonzero(color == c) for c in range(color.max() + 1)]


def springs(quads):
    """Pairs of corners that keep their distance: edges, diagonals, and corners two edges apart on one line, which resist a fold."""
    sides = np.concatenate([np.c_[quads[:, i], quads[:, (i + 1) % 4], quads[:, (i + 3) % 4], quads[:, (i + 2) % 4]] for i in range(4)])
    sides[sides[:, 0] > sides[:, 1]] = sides[sides[:, 0] > sides[:, 1]][:, [1, 0, 3, 2]]
    sides = sides[np.lexsort((sides[:, 1], sides[:, 0]))]
    twin = np.flatnonzero((sides[1:, :2] == sides[:-1, :2]).all(1))
    over = np.concatenate([np.c_[sides[twin, k], sides[twin, k - 2], sides[twin + 1, k]] for k in (2, 3)])
    return np.unique(sides[:, :2], axis=0), np.concatenate([quads[:, [0, 2]], quads[:, [1, 3]]]), over


def drape(at, quads, skin, bone, poses, pinned, room, slack, bend, settle=60, steps=12, thick=0.004, drag=0.4):
    """Lets cloth fall over a moving body. `skin(mats)` gives the points and normals of the body, `poses` the matrices of every picture,
    `slack(middle, way)` how much longer than drawn the cloth is there in that direction, `bend` how much each corner resists a fold,
    `room` the largest way to the body that still counts as a touch."""
    edges, diagonals, over = springs(quads)
    size = lambda p: np.linalg.norm(at[p[:, 0]] - at[p[:, 1]], axis=1)
    longer = lambda p: slack((at[p[:, 0]] + at[p[:, 1]]) / 2, unit(at[p[:, 0]] - at[p[:, 1]]))
    fold = np.c_[over[:, 0], over[:, 2]]
    straight = (np.linalg.norm(at[over[:, 0]] - at[over[:, 1]], axis=1) + np.linalg.norm(at[over[:, 1]] - at[over[:, 2]], axis=1)) * longer(fold)
    batches = []
    for pairs, rest, stiff in ((edges, size(edges) * longer(edges), 0.95), (diagonals, size(diagonals) * longer(diagonals), 0.25), (fold, straight, bend[over[:, 1]])):
        batches += [(pairs[g, 0], pairs[g, 1], rest[g], stiff if isinstance(stiff, float) else stiff[g]) for g in groups_of(pairs)]
    free = np.ones(len(at))
    free[pinned] = 0
    middle = np.flatnonzero(at[:, 0] < 1e-6)
    x, v, last, dt = at.copy(), np.zeros_like(at), poses[0], 1 / 60 / steps
    for mats in list(poses) + [poses[-1]] * settle:
        # The cloth first follows the body as if it were glued to it, then it falls.
        a, b = np.einsum("vp,pij->vij", bone, last), np.einsum("vp,pij->vij", bone, mats)
        x = np.einsum("vij,vj->vi", b[:, :, :3], np.linalg.solve(a[:, :, :3], (x - a[:, :, 3])[..., None])[..., 0]) + b[:, :, 3]
        last = mats
        points, normals = skin(mats)
        tree = cKDTree(points)
        for step in range(steps):
            if step % 4 == 0:
                far, near = tree.query(x, distance_upper_bound=room)
                touch = np.flatnonzero((far < room) & (free > 0))
                p, n = points[near[touch]], normals[near[touch]]
            v[:, 1] -= 9.81 * dt
            v *= 1 - drag / steps
            was = x.copy()
            x = x + v * dt * free[:, None]
            for i, j, rest, stiff in batches:
                d = x[i] - x[j]
                size_ = np.sqrt(np.einsum("ij,ij->i", d, d))
                wi, wj = free[i], free[j]
                k = stiff * (size_ - rest) / np.maximum(1e-9, size_ * (wi + wj))
                # What resists a fold only pushes.
                if not isinstance(stiff, float):
                    k = np.minimum(k, 0)
                d *= k[:, None]
                x[i] -= d * wi[:, None]
                x[j] += d * wj[:, None]
            deep = np.einsum("ij,ij->i", x[touch] - p, n) - thick
            hit = deep < 0
            t = touch[hit]
            x[t] -= deep[hit, None] * n[hit]
            # Cloth sticks to what it lies on.
            slide = x[t] - was[t]
            slide -= n[hit] * np.einsum("ij,ij->i", slide, n[hit])[:, None]
            x[t] -= 0.5 * slide
            x[:, 0] = np.maximum(x[:, 0], 0)
            x[middle, 0] = 0
            v = (x - was) / dt
    return x


# The bones of athlete.ts: those on the middle of the body, then those of one side.
MIDDLE = ["pelvis", "spine1", "spine2", "spine3", "spine4", "chest", "neck1", "neck2", "head"]
SIDE = ["clavicle", "shoulder1", "shoulder2", "upper0", "upper1", "upper2", "upper3", "elbow", "fore0", "fore1", "fore2", "fore3", "fore4", "wrist1", "wrist2", "palm", "hand",
        "hip1", "hip2", "thigh0", "thigh1", "thigh2", "knee", "shin0", "shin1", "shin2", "foot", "toe1", "toe2", "toe"]
BONES = MIDDLE + SIDE
SPINE = [0.15, 0.32, 0.5, 0.68, 0.85, 1.0]


def hats(t, knots):
    """How near each value is to each of the knots: linear from one knot to the next, 1 beyond the ends."""
    return np.stack([np.interp(t, knots, row) for row in np.eye(len(knots))], 1)


def neck(at):
    """The neck turns between the collar (0), which is low in front, and the jaw and the rim of the helmet (1)."""
    low, high = np.interp(at[:, 2], [-0.07, 0, 0.09], [1.565, 1.53, 1.48]), np.interp(at[:, 2], [-0.07, 0, 0.05, 0.1], [1.63, 1.6, 1.585, 1.565])
    return (at[:, 1] - low) / (high - low)


def rig(at, parts, joints):
    """From the shares of the nine parts to the shares of the bones, for corners in the stance."""
    out = np.zeros((len(at), len(BONES)))

    def put(names, rows):
        for name, row in zip(names, rows.T):
            out[:, BONES.index(name)] += row

    limb = lambda a, b: np.clip((at - joints[a]) @ unit(joints[b] - joints[a]) / np.linalg.norm(joints[b] - joints[a]), 0, 1)
    trunk, head, clavicle, upper, fore, hand, thigh, shin, foot = parts.T
    arm, leg = upper + fore + hand, thigh + shin + foot
    # On the middle of the body nothing may follow one side alone. Around the crotch the thigh takes over slowly, further down at once.
    leg = leg * ease(at[:, 0] / np.interp(at[:, 1], [CROTCH - 0.13, CROTCH - 0.02], [0.012, 0.075]))
    # A joint hands over from one bone to the next through helpers that take a part of the bend.
    thirds = [0, 1 / 3, 2 / 3, 1]
    (free, *arms), (loose, *legs) = hats(arm, thirds).T, hats(leg, thirds).T
    rest = trunk + head + clavicle
    trunk = np.where(rest < 1e-6, 1, trunk)
    scale = free * loose / np.where(rest < 1e-6, 1, rest)
    put(MIDDLE[:6], hats((at[:, 1] - joints["hip"][1]) / TRUNK, SPINE) * (trunk * scale)[:, None])
    put(MIDDLE[5:], hats(neck(at), [0, 0.35, 0.68, 1]) * (head * scale)[:, None])
    put(["clavicle"], (clavicle * scale)[:, None])
    put(["shoulder1", "shoulder2", "hip1", "hip2"], np.stack(arms[:2] + legs[:2], 1))
    e = (fore + hand) / np.maximum(1e-9, arm)
    put([f"upper{i}" for i in range(4)], hats(limb("shoulder", "elbow"), thirds) * (arms[2] * (1 - e) ** 2)[:, None])
    put(["elbow"], (arms[2] * 2 * e * (1 - e))[:, None])
    put([f"fore{i}" for i in range(5)], hats(limb("elbow", "wrist"), [0.25, 0.45, 0.65, 0.85, 1]) * (arms[2] * e ** 2)[:, None])
    k = (shin + foot) / np.maximum(1e-9, leg)
    put([f"thigh{i}" for i in range(3)], hats(limb("hip", "knee"), [0, 0.5, 1]) * (legs[2] * (1 - k) ** 2)[:, None])
    put(["knee"], (legs[2] * 2 * k * (1 - k))[:, None])
    put([f"shin{i}" for i in range(3)], hats(limb("knee", "ankle"), [0, 0.5, 1]) * (legs[2] * k ** 2)[:, None])
    return out / out.sum(1, keepdims=True)


STUFFS = ["shirt", "trousers", "belt", "sleeve", "glove", "skin", "shoe", "sole", "helmet", "trim", "cap", "leather", "lace"]


class Piece:
    """A part of the left half in the stance: corners, normals, triangles, what each triangle is made of and who shows it, the shares of the bones, and how
    readily each corner gives way when athlete.ts evens the cloth out (0 to 1)."""

    def __init__(self, at, normal, faces, stuff, bones, when=ALL, give=0.0, loose=None):
        # Corners on the same spot that face the same way are one. What is empty then goes, with the corners nobody uses.
        pairs = np.array(list(cKDTree(at).query_pairs(1e-6)), int).reshape(-1, 2)
        pairs = pairs[np.einsum("ij,ij->i", normal[pairs[:, 0]], normal[pairs[:, 1]]) > 0.5]
        one = connected_components(csr_matrix((np.ones(len(pairs)), (pairs[:, 0], pairs[:, 1])), (len(at), len(at))), directed=False)[1]
        faces, stuff = one[np.asarray(faces)], np.broadcast_to(np.asarray([STUFFS.index(s) for s in np.atleast_1d(stuff)]), len(faces))
        spots = np.zeros((one.max() + 1, 3))
        spots[one] = at
        a, b, c = (spots[faces[:, k]] for k in range(3))
        real = np.linalg.norm(np.cross(b - a, c - a), axis=1) > 1e-10
        used, faces = np.unique(faces[real], return_inverse=True)
        self.faces, self.stuff, self.when = faces.reshape(-1, 3), stuff[real].copy(), np.broadcast_to(when, len(real))[real]
        # What only one side shows may reach over the middle.
        self.whole = self.when.max() < FIRST
        mean = lambda v: np.stack([np.bincount(one, column) for column in v.T], 1)[used] / np.bincount(one)[used][:, None]
        self.at, self.normal, self.bones, self.give = spots[used], mean(normal), mean(bones), mean(np.broadcast_to(give, len(at)).astype(float)[:, None])[:, 0]
        self.deep, self.least = np.zeros(len(used)), 0.0
        # Where the corners of a hand are when it has let go.
        self.loose = None if loose is None else mean(loose)
        middle = self.whole & (np.abs(self.at[:, 0]) < 1e-5)
        self.at[middle, 0] = self.normal[middle, 0] = 0
        self.normal = unit(self.normal)
        # What lies on the middle belongs to both sides and cannot follow one of them.
        if self.bones[middle].any():
            self.bones[middle, len(MIDDLE):] = 0
            self.bones /= self.bones.sum(1, keepdims=True)


def triangles(quads):
    """Two for each quad. Both have its diagonal between their last corner and their first: render.ts draws no line there."""
    return np.concatenate([quads[:, [0, 1, 2]], quads[:, [2, 3, 0]]])


def links(quads, count):
    """Gives each corner the mean of its neighbours."""
    pairs = np.concatenate([quads[:, [i, (i + 1) % quads.shape[1]]] for i in range(quads.shape[1])])
    pairs = np.concatenate([pairs, pairs[:, ::-1]])
    link = csr_matrix((np.ones(len(pairs)), (pairs[:, 0], pairs[:, 1])), (count, count))
    return link.multiply(1 / np.maximum(1, np.asarray(link.sum(1)))).tocsr()


def smooth(values, quads, times):
    """Spreads values over a sheet."""
    link = links(quads, len(values))
    for _ in range(times):
        values = 0.5 * values + 0.5 * (link @ values)
    return values


def write(pieces, joints, grip):
    for p in pieces:
        a, b, c = (p.at[p.faces[:, k]] for k in range(3))
        assert np.isfinite(np.concatenate([p.at, p.normal, p.bones, p.open[:, None]], 1)).all(), "a corner got lost"
        assert (np.einsum("ij,ij->i", np.cross(b - a, c - a), p.normal[p.faces].sum(1)) > 0).mean() > 0.95, "a piece is inside out"
    corners = np.cumsum([0] + [len(p.at) for p in pieces])
    at, normal, bones = (np.concatenate([getattr(p, name) for p in pieces]) for name in ("at", "normal", "bones"))
    light, give = np.concatenate([p.open for p in pieces]), np.concatenate([p.give for p in pieces])
    faces, stuff, when = np.concatenate([p.faces + c for p, c in zip(pieces, corners)]), np.concatenate([p.stuff for p in pieces]), np.concatenate([p.when for p in pieces])
    order = np.lexsort((stuff, when))
    faces, stuff, when = faces[order], stuff[order], when[order]
    cuts = np.r_[0, np.flatnonzero(np.diff(when * 16 + stuff)) + 1, len(faces)]
    runs = [[int(stuff[a]), int(b - a), int(when[a])] for a, b in zip(cuts, cuts[1:])]
    at = at / S
    # The hand that lets go comes last.
    loose = pieces[-1].loose / S
    low, high = np.minimum(at.min(0), loose.min(0)), np.maximum(at.max(0), loose.max(0))
    step = (high - low).max() / 65534
    # The middle of the body is a whole number of steps from the side.
    first = np.array([np.ceil(-low[0] / step), *(-low[1:] / step)])
    spots = lambda p: np.round(p / step + first).astype("<u2")
    raw, own = spots(at), ~np.concatenate([np.full(len(p.at), p.whole) for p in pieces])
    # Only what one side alone shows may reach over the middle, and it never counts as that.
    raw[:, 0] = np.where(own, raw[:, 0] + (raw[:, 0] == first[0]), np.maximum(raw[:, 0], first[0]))
    best = np.argsort(-bones, 1, kind="stable")[:, :4]
    share = np.take_along_axis(bones, best, 1)
    share = share / share.sum(1, keepdims=True) * 255
    whole = np.floor(share).astype(int)
    # The largest remainders make the sum whole again.
    rank = np.argsort(np.argsort(whole - share, 1), 1)
    whole += rank < (255 - whole.sum(1))[:, None]
    data = b"".join(v.tobytes() for v in (raw, spots(loose), faces.astype("<u2"), np.round(normal * 32767).astype("<i2"), np.round(light.clip(0, 1) * 255).astype("u1"), best.astype("u1"), whole.astype("u1"), np.round(give.clip(0, 1) * 255).astype("u1")))
    rest = {k: [round(float(c), 4) for c in v / S] for k, v in joints.items() if k != "eye"} | {k: [round(float(c), 5) for c in v] for k, v in grip.items()} | {"held": [round(float(c), 4) for c in BALL_AT * [-1, 1, 1] / (100 * S)]}
    js = lambda v: json.dumps(v).replace('"', "'")
    fields = ", ".join(f"{k}: {js(v)}" for k, v in rest.items())
    text = f"""/** Made by tools/make_athlete.py. Do not edit. */
export const ATHLETE = {{
  corners: {len(at)},
  freed: {len(loose)},
  runs: {js(runs)},
  box: {js([round(float(v), 4) for v in first] + [float(step)])},
  rest: {{ {fields} }},
  data: '{base64.b64encode(data).decode()}',
}}
"""
    for name, sides in (("batter", [(ALL, BATTER)] * 2), ("fielder", [(ALL, FIELDER, FIRST), (ALL, FIELDER, SECOND)])):
        shown = [faces[np.isin(when, side)] for side in sides]
        used = [np.unique(side) for side in shown]
        count, size = sum(map(len, used)) - int((raw[used[0], 0] == first[0]).sum()), sum(map(len, shown))
        print(f"{name}: {count} corners, {size} triangles, {len(text) / 1024:.0f} KB")
        assert count <= MOST[0] and size <= MOST[1] and len(text) <= MOST[2], "more than the page can take"
    (ROOT / "src/core/figure/athlete.data.ts").write_text(text, "utf8", newline="\n")


def simplify(at, faces, goal, care=None):
    """Joins corners where the surface changes least until `goal` triangles are left. Corners on the middle of the body stay on it, the rim stays in place,
    and the higher the `care` for a corner, the longer the shape around it lasts."""
    at = [tuple(p) for p in at.tolist()]
    faces = [tuple(f) for f in faces.tolist()]
    around = [set() for _ in at]
    for n, f in enumerate(faces):
        for v in f:
            around[v].add(n)
    cost = [np.zeros((4, 4)) for _ in at]
    middle = [abs(p[0]) < 1e-6 for p in at]
    rims = {}
    for f in faces:
        a, b, c = (np.array(at[v]) for v in f)
        n = np.cross(b - a, c - a)
        size = np.linalg.norm(n)
        if size < 1e-14:
            continue
        plane = np.r_[n / size, -(n @ a) / size]
        for v in f:
            # A corner on the middle has the same triangles on the other side.
            for side in (plane, plane * [-1, 1, 1, 1])[:1 + middle[v]]:
                cost[v] += np.outer(side, side) * size * (1 if care is None else care[v])
        for i in range(3):
            key = tuple(sorted((f[i], f[(i + 1) % 3])))
            rims.setdefault(key, []).append(n / size)
    fixed = set()
    for (i, j), sides in rims.items():
        if len(sides) == 1:
            a, b = np.array(at[i]), np.array(at[j])
            if middle[i] and middle[j]:
                n = np.array([1.0, 0, 0])
                weight = 10 * (b - a) @ (b - a)
            else:
                fixed |= {i, j}
                continue
            plane = np.r_[n, -(n @ a)]
            cost[i] += np.outer(plane, plane) * weight
            cost[j] += np.outer(plane, plane) * weight

    def plan(i, j):
        if i in fixed and j in fixed:
            return None
        q = cost[i] + cost[j]
        a, b = at[i], at[j]
        spots = [a] if i in fixed else [b] if j in fixed else [a, b, tuple((a[k] + b[k]) / 2 for k in range(3))]
        if middle[i] != middle[j]:
            spots = [a] if middle[i] else [b]
            if (j if middle[i] else i) in fixed:
                return None
        elif len(spots) == 3:
            m = q[:3, :3] + np.eye(3) * 1e-9 * np.trace(q[:3, :3])
            try:
                best = np.linalg.solve(m, -q[:3, 3])
                if middle[i]:
                    best[0] = 0
                if np.linalg.norm(best - spots[2]) < 2 * np.linalg.norm(np.subtract(a, b)):
                    spots.append(tuple(best.tolist()))
            except np.linalg.LinAlgError:
                pass
        size = sum((a[k] - b[k]) ** 2 for k in range(3))
        # A little weight on the length keeps the triangles even.
        return min((float(np.array([*p, 1]) @ q @ np.array([*p, 1])) + 3e-5 * size * size ** 0.5, p) for p in spots)

    heap, age = [], [0] * len(at)
    for i, j in rims:
        if (best := plan(i, j)) is not None:
            heapq.heappush(heap, (best[0], i, j, 0, 0, best[1]))
    left, dead = sum(1 for _ in faces), [False] * len(at)
    while left > goal and heap:
        _, i, j, ai, aj, spot = heapq.heappop(heap)
        if dead[i] or dead[j] or age[i] != ai or age[j] != aj:
            continue
        shared = around[i] & around[j]
        near = lambda v: {w for f in around[v] for w in faces[f]} - {v}
        if len(near(i) & near(j)) != len(shared):
            continue
        ok = True
        for v in (i, j):
            for f in around[v] - shared:
                p = [np.array(at[w]) for w in faces[f]]
                q = [np.array(spot) if w == v else p[k] for k, w in enumerate(faces[f])]
                n, m = np.cross(p[1] - p[0], p[2] - p[0]), np.cross(q[1] - q[0], q[2] - q[0])
                if n @ m < 0.3 * np.linalg.norm(n) * np.linalg.norm(m) or np.linalg.norm(m) < 1e-10:
                    ok = False
        if not ok:
            continue
        for f in shared:
            for w in faces[f]:
                around[w].discard(f)
        for f in around[j]:
            faces[f] = tuple(i if w == j else w for w in faces[f])
        around[i] |= around[j]
        around[j] = set()
        dead[j] = True
        left -= len(shared)
        at[i], cost[i] = spot, cost[i] + cost[j]
        middle[i] = middle[i] or middle[j]
        if j in fixed:
            fixed.add(i)
        age[i] += 1
        for w in near(i):
            a, b = min(i, w), max(i, w)
            if (best := plan(a, b)) is not None:
                heapq.heappush(heap, (best[0], a, b, age[a], age[b], best[1]))
    used = sorted({f for s in around for f in s})
    faces = np.array([faces[f] for f in used])
    names, faces = np.unique(faces, return_inverse=True)
    at = np.array(at)[names]
    return at, paired(at, faces.reshape(-1, 3))


def paired(at, faces):
    """Turns triangles so that as many as can be make a quad with a neighbour, the squarest ones first: both then have its diagonal between their last corner and their first."""
    sides, normal = {}, unit(np.cross(at[faces[:, 1]] - at[faces[:, 0]], at[faces[:, 2]] - at[faces[:, 0]]))
    for n, f in enumerate(faces):
        for k in range(3):
            sides.setdefault(tuple(sorted((f[k], f[k - 1]))), []).append((n, f[k - 2]))
    found = []
    for (a, b), both in sides.items():
        if len(both) == 2:
            (m, c), (n, d) = both
            way = unit(np.diff(at[[a, c, b, d, a]], axis=0))
            found.append((np.abs(np.einsum("ij,ij->i", way, np.roll(way, 1, 0))).max() + 2 * (1 - normal[m] @ normal[n]), m, c, n, d))
    faces, done = faces.copy(), set()
    for bad, m, c, n, d in sorted(found):
        if bad < 0.85 and not {m, n} & done:
            done |= {m, n}
            for t, top in ((m, c), (n, d)):
                faces[t] = np.roll(faces[t], 1 - list(faces[t]).index(top))
    return faces


def carried(at, old, normals):
    """The normals of the finer surface at the corners of the coarser one."""
    far, near = cKDTree(old).query(at, 6)
    n = normals[near]
    share = np.maximum(0, np.einsum("nkj,nj->nk", n, n[:, 0])) / (far + 0.2 * far[:, [5]] + 1e-9)
    n = np.einsum("nk,nkj->nj", share, n)
    # On the middle both halves have the same one.
    n[np.abs(at[:, 0]) < 1e-6, 0] = 0
    return unit(n)


def sphere(count):
    """Directions spread evenly over all sides."""
    i = np.arange(count) + 0.5
    y, w = 1 - 2 * i / count, np.pi * (1 + 5 ** 0.5) * i
    r = np.sqrt(1 - y * y)
    return np.stack([r * np.cos(w), y, r * np.sin(w)], 1)


def sight(points, normals, at, faces, ways, pixel=0.004, lift=0.004, reach=None):
    """For each point and each way whether it is free to see out there, past all triangles, or only past those within `reach`."""
    a, b, c = at[faces[:, 0]], at[faces[:, 1]], at[faces[:, 2]]
    longest = np.sqrt(np.max([((a - b) ** 2).sum(1), ((b - c) ** 2).sum(1), ((c - a) ** 2).sum(1)], 0))
    cover = []
    for n in np.unique(steps := np.clip(np.ceil(longest / pixel * 1.3).astype(int), 1, 40)):
        u, v = (g.ravel() for g in np.meshgrid(np.arange(n + 1) / n, np.arange(n + 1) / n))
        u, v = u[u + v <= 1 + 1e-9], v[u + v <= 1 + 1e-9]
        t = steps == n
        cover.append((a[t][:, None] * (1 - u - v)[:, None] + b[t][:, None] * u[:, None] + c[t][:, None] * v[:, None]).reshape(-1, 3))
    cover = np.concatenate(cover)
    eyes, out = points + normals * lift, np.zeros((len(points), len(ways)), bool)
    for k, way in enumerate(ways):
        right = unit(np.cross([0.123, 1, 0.217], way))
        up = np.cross(way, right)
        project = lambda p: (np.round((p @ right - low[0]) / pixel).astype(int), np.round((p @ up - low[1]) / pixel).astype(int))
        low = np.array([(cover @ right).min(), (cover @ up).min()]) - 3 * pixel
        size = [int((cover @ d).max() / pixel - l / pixel) + 8 for d, l in zip((right, up), low)]
        i, j = project(cover)
        depth = np.full(size, -np.inf)
        np.maximum.at(depth, (i, j), cover @ way)
        i, j = project(eyes)
        inside = (i >= 0) & (j >= 0) & (i < size[0]) & (j < size[1])
        far = np.where(inside, depth[np.where(inside, i, 0), np.where(inside, j, 0)], -np.inf) - eyes @ way
        out[:, k] = far < pixel if reach is None else (far < pixel) | (far > reach)
    return out


# Height of the line between the lips.
LIPS = HEAD - 0.0645


def head(at, quads, parts, eye):
    """Face, ears and neck, as fine as MakeHuman has them. What nobody can see, the inside of the mouth and of the eyes, is left out."""
    pick = ((parts[:, 1] > 0.05) | (at[:, 1] > HEAD - SKULL - 0.08) & (np.hypot(at[:, 0], at[:, 2]) < 0.12))[quads].any(1)
    names, faces = np.unique(triangles(quads[pick]), return_inverse=True)
    faces, p, share = faces.reshape(-1, 3), at[names], parts[names]
    p[np.abs(p[:, 0]) < 2e-4, 0] = 0
    link = links(faces, len(p))

    def grown(inner):
        """Every corner in the middle of its neighbours: a pocket unfolds to a smooth skin over its opening."""
        p[inner] = spsolve((identity(len(p)) - link).tocsr()[inner][:, inner].tocsc(), link[inner][:, ~inner] @ p[~inner])

    # The lids grow together.
    far = np.linalg.norm((p - eye) / [0.021, 0.0145, 0.03], axis=1)
    socket = (np.linalg.norm(p - eye, axis=1) < 0.02) & (np.einsum("ij,ij->i", corner_normals(p, faces), p - eye) < 0)
    grown((far < 1) | socket)
    far[socket] = 0
    p += (smooth(p, faces, 12) - p) * ease((1.35 - far) / 0.3)[:, None]
    # A calm mannequin: under the brow a hollow, in it the ball of the eye, and on that the edges of the two lids.
    x, y, ahead = p[:, 0] - eye[0], p[:, 1] - eye[1] + 0.0035, p[:, 2] > 0.03
    lid = lambda past, high: high * ease(past / 0.0024 + 0.5) * np.exp(-(np.maximum(0, past) / 0.0065) ** 2 - (x / 0.0145) ** 6)
    p[:, 2] += ahead * (0.0070 * np.exp(-(x / 0.0135) ** 2 - (y / 0.0095) ** 2) - 0.0046 * np.exp(-(x / 0.021) ** 2 - ((y - 0.004) / 0.0125) ** 2) + 0.0022 * np.exp(-((x + 0.002) / 0.024) ** 2 - ((y - 0.0235) / 0.0065) ** 2)
                        + lid(y - 0.0022 + 16 * x * x, 0.0018) + lid(-0.0056 + 14 * x * x - y, 0.0007))

    def look():
        normals = corner_normals(p, faces)
        normals[p[:, 0] == 0, 0] = 0
        normals = unit(normals)
        seen = sight(p, normals, *doubled(p, faces), ways := sphere(120), 0.0015, 0.0015)
        return normals, (seen & (normals @ ways.T > 0.1)).sum(1) > 5

    middle, (_, seen) = p[:, 0] == 0, look()
    # The mouth is the bag behind the lips.
    dark = np.flatnonzero(~seen)
    bag, q = connected_components(link[dark][:, dark], directed=False)[1], p[dark]
    mouth = np.zeros(len(p), bool)
    mouth[dark[bag == np.bincount(bag[(np.abs(q[:, 1] - HEAD + 0.065) < 0.01) & (q[:, 0] < 0.03) & (q[:, 2] > 0.06)]).argmax()]] = True
    grown(mouth)
    p += (smooth(p, faces, 8) - p) * np.minimum(1, 3 * smooth(mouth.astype(float), faces, 4))[:, None]
    # The lips lie back in the face, and a shallow line closes them.
    y, ahead = p[:, 1] - LIPS, p[:, 2] > 0.05
    p += (smooth(p, faces, 10) - p) * (ahead * np.exp(-(p[:, 0] / 0.026) ** 4 - (y / 0.0060) ** 2))[:, None]
    p[:, 2] -= ahead * (0.0042 * np.exp(-(p[:, 0] / 0.026) ** 2 - (y / 0.0125) ** 2) + 0.0011 * np.exp(-((y + 10 * p[:, 0] ** 2 - 0.001) / 0.0021) ** 2 - (p[:, 0] / 0.023) ** 6))
    # The groove below the nose is half as deep.
    p += (smooth(p, faces, 25) - p) * (0.7 * ahead * np.exp(-(p[:, 0] / 0.010) ** 4 - ((y - 0.0145) / 0.0075) ** 4))[:, None]
    # A little more bone: the cheek, the hollow below it and the corner of the jaw.
    for high, spot, size in ((0.0030, [0.062, HEAD - 0.010, 0.066], [0.03, 0.012, 0.030]), (-0.0030, [0.053, HEAD - 0.044, 0.070], [0.03, 0.016, 0.022]), (0.0035, [0.054, HEAD - 0.076, 0.028], [0.03, 0.014, 0.022])):
        p += (high * np.exp(-(((p - spot) / size) ** 2).sum(1)))[:, None] * unit(corner_normals(p, faces))
    p[middle, 0] = 0
    normals, seen = look()
    return p, faces[(seen | (far < 1.35) | mouth)[faces].any(1)], normals, share


def doubled(at, faces):
    """Both halves."""
    return np.concatenate([at, at * [-1, 1, 1]]), np.concatenate([faces, faces[:, ::-1] + len(at)])


def curve(knots, values, t):
    """A smooth line through values that never swings past them."""
    return PchipInterpolator(knots, values, axis=0)(np.clip(t, knots[0], knots[-1]))


def grid_quads(rows, columns, ring=False):
    """The quads between the lines of a grid. Counterclockwise from outside if the columns run to the left and the rows down."""
    c = np.arange(columns if ring else columns - 1)
    return np.concatenate([np.stack([r * columns + c, (r + 1) * columns + c, (r + 1) * columns + (c + 1) % columns, r * columns + (c + 1) % columns], 1) for r in range(rows - 1)])


def sheets(*grids, ring=False, flip=False):
    """Grids of points as one mesh with normals. An edge between two grids stays sharp."""
    at, normal, quads, start = [], [], [], 0
    for g in grids:
        p, q = g.reshape(-1, 3), grid_quads(g.shape[0], g.shape[1], ring)
        q = q[:, ::-1] if flip else q
        n = corner_normals(p, q)
        at.append(p)
        normal.append(n)
        quads.append(q + start)
        start += len(p)
    return np.concatenate(at), np.concatenate(normal), np.concatenate(quads)


def tube(*grids, ring=True):
    """Rings around something, or parts of rings, as one mesh that faces away from the middle of each row."""
    at, normal, quads = sheets(*grids, ring=ring)
    away = np.concatenate([(g - g.mean(1, keepdims=True)).reshape(-1, 3) for g in grids[:1]])
    return (at, normal, quads) if (normal[:len(away)] * away).sum() > 0 else (at, -normal, quads[:, ::-1])


# How far the back of the left hand leans from square to the handle in the stance, toward the little finger.
LEAN = np.radians(12)
# Radius of the handle, in centimetres. The hand is posed around a handle that runs through the origin: x to the back of the hand, y along the handle to the thumb,
# z from the wrist to the knuckles.
HANDLE = 1.35
# How large the hand is against the one of MakeHuman: across, along the fingers. Where the knuckle of the middle finger lies: behind the handle, beyond it.
ACROSS, LONG, KNUCKLE = 0.89, 0.90, (2.75, 0.9)
# The fingers from the second to the fifth: how far the middle of each stays from the middle of the handle, and where on the handle it lies.
FINGERS = {2: (2.18, 2.8), 3: (2.2, 0.95), 4: (2.15, -0.93), 5: (2.02, -2.72)}
# The joints of the thumb after its root: beside the first finger, then across the first two.
THUMB = np.array([(-1.5, 3.6, -2.8), (-3.6, 2.35, -0.4), (-3.4, 0.65, 1.1)])
# The cuff: how far behind the handle each ring lies, and how far off what it covers.
CUFF = [(-6.75, -0.1), (-6.8, 0.2), (-7.9, 0.26), (-9.5, 0.26), (-11.1, 0.16), (-10.8, -0.3)]


# How large the bare hand is against the one of MakeHuman. The ball in it: its radius, its middle from the middle of the palm in the axes above, and where the joints of
# each finger after its root are, from the middle of the ball: two fingers over it with their pads on the far side, the thumb under it, the others beside it.
BARE_SIZE, BALL_SIZE, BALL_AT = 0.95, 3.65, np.array([-4.7, 1.35, 6.3])
BALL_GRIP = {1: [(-1.1, 3.0, -6.0), (-3.0, 1.9, -3.3), (-4.15, 0.55, -0.9)], 2: [(4.85, 1.75, -0.2), (3.62, 1.35, 1.95), (1.55, 1.05, 3.85)], 3: [(4.95, -0.8, 0.55), (3.35, -1.0, 2.75), (1.0, -1.0, 4.1)],
             4: [(2.9, -3.6, -0.4), (0.75, -4.35, 1.1), (-1.9, -4.05, 0.6)], 5: [(2.2, -5.2, -2.3), (0.3, -5.5, -1.5), (-1.7, -4.9, -2.3)]}
# How much more than at rest each finger is bent once it has let go, and how many degrees of that each of its bones takes.
LET_GO, EACH = {2: 0.6, 3: 0.9, 4: 1.15, 5: 1.35}, (14, 16, 10)
# The hem of the sleeve over the bare wrist: how far behind the middle of the palm each ring lies, and how far off what it covers.
SLEEVE_END = [(-10.3, -0.1), (-10.2, 0.13), (-8.15, 0.17), (-8.5, -0.5)]
# The fielder's glove as one bent sheet of leather in the axes of the hand, in centimetres. Across: the outside of the little finger, the grooves between the four stalls, both edges of the web,
# the outside of the thumb. Along: from the heel to the tips.
ACROSS_GLOVE, ALONG_GLOVE = [0, 1, 2, 3, 4, 5.7, 7], [0, 0.2, 0.4, 0.6, 0.8, 1]
GLOVE = np.array([
    [(0.2, -5.1, -7.9), (-2.8, -3.8, -8.6), (-3.4, -1.4, -8.8), (-3.4, 0.7, -8.8), (-3.4, 2.0, -8.7), (-3.1, 3.5, -8.5), (0.1, 5.2, -7.7)],
    [(-1.4, -6.4, -2.0), (-2.7, -4.2, -2.3), (-2.6, -1.6, -2.5), (-2.7, 1.0, -2.5), (-3.2, 3.0, -2.5), (-4.1, 5.4, -2.5), (-4.4, 7.9, -2.6)],
    [(-2.6, -7.2, 3.8), (-1.7, -4.2, 4.0), (-1.2, -0.9, 4.2), (-1.2, 2.4, 4.2), (-1.9, 5.4, 3.6), (-4.0, 7.6, 2.6), (-7.6, 9.9, 1.6)],
    [(-3.7, -7.7, 9.2), (-2.3, -4.4, 10.0), (-1.6, -0.8, 10.6), (-1.6, 2.9, 10.6), (-2.5, 6.6, 9.8), (-7.0, 10.4, 7.0), (-10.8, 11.6, 5.2)],
    [(-5.8, -7.8, 14.0), (-4.2, -4.4, 15.4), (-3.4, -0.6, 16.4), (-3.4, 3.2, 16.4), (-4.5, 7.2, 15.2), (-10.0, 12.2, 10.6), (-13.6, 12.4, 8.2)],
    [(-8.4, -7.5, 17.6), (-7.0, -4.2, 19.6), (-6.3, -0.4, 20.9), (-6.3, 3.3, 20.9), (-7.2, 7.2, 19.6), (-13.2, 12.9, 13.6), (-16.3, 12.3, 10.6)]])
# How far the stalls stand off that sheet, where the woven web begins, and how many strips it has across and along.
STALL, WEB, STRIPS = [5.3, 5.2, 4.4, 3.3, 2.8, 2.4], 0.42, (3, 5)


def left_hand():
    """MakeHuman's left hand with its wrist: corners in centimetres, quads, how much the palm and then each of the three bones of every finger moves a corner, the joints.
    The wrist lies in the origin, x points to the back of the hand, y to the thumb, z to the knuckles."""
    at, quads, groups = human()
    whole = quads[groups == "body"]
    middle = lambda name: at[np.unique(quads[groups == f"joint-l-{name}"])].mean(0)
    joints, wrist = {(f, k): middle(f"finger-{f}-{k}") for f in range(1, 6) for k in range(1, 5)}, middle("hand")
    ahead = unit(sum(joints[f, 1] for f in FINGERS) / 4 - wrist)
    top = joints[2, 1] - joints[5, 1]
    top = unit(top - ahead * (top @ ahead))
    own = np.stack([np.cross(top, ahead), top, ahead], 1) * 180 / np.ptp(at[:whole.max() + 1, 1])
    share, near = np.zeros((whole.max() + 1, 16)), np.zeros(whole.max() + 1)
    for name, rows in json.loads(fetch("rigs/default_weights.mhw"))["weights"].items():
        if name.endswith(".L") and name.startswith(("finger", "wrist", "metacarpal", "lowerarm")):
            column = 3 * int(name[6]) + int(name[8]) - 3 if name.startswith("finger") else 0
            for n, w in rows:
                if n < len(near):
                    share[n, column] += w
                    near[n] += w
    faces = whole[(near[whole] > 0.9).all(1) & (((at[whole] - wrist) @ own)[..., 2] > -4).all(1)]
    names, faces = np.unique(faces, return_inverse=True)
    return (at[names] - wrist) @ own, faces.reshape(-1, 4), share[names] / share[names].sum(1, keepdims=True), {k: (v - wrist) @ own for k, v in joints.items()}


def bend_fingers(p, share, joints, way):
    """Turns the bones of the fingers. `way(finger, bone, start, size)` says where each points."""
    moves = [(np.eye(3), np.zeros(3), np.zeros(3))]
    for f in range(1, 6):
        m, spot = np.eye(3), joints[f, 1]
        for k in range(3):
            bone = joints[f, k + 2] - joints[f, k + 1]
            size = np.linalg.norm(bone)
            to = way(f, k, spot, size)
            m = turn(m @ bone, to) @ m
            moves.append((m, joints[f, k + 1], spot))
            spot = spot + to * size
    return np.einsum("vk,vkj->vj", share, np.stack([(p - a) @ m.T + b for m, a, b in moves], 1))


def around_rod(spot, size, far, on, share=1.0):
    """The way of a bone that lies on the round of a rod along y, as near to its middle as `far`, and heads for that place along it."""
    side = (on - spot[1]) * share / size
    angle = np.arctan2(spot[0], -spot[2]) - np.arcsin(min(1, far / np.hypot(spot[0], spot[2])))
    return np.array([-np.sin(angle), 0, np.cos(angle)]) * np.sqrt(1 - side ** 2) + [0, side, 0]


def fist():
    """The left hand closed around the handle, in a glove: corners in centimetres, quads."""
    p, faces, share, joints = left_hand()
    knuckle = joints[3, 1][2]

    def shaped(p):
        """The palm goes from the wrist, which lies in line with the fore arm, back and up to the knuckles."""
        x, y, z = p.T
        z = np.where(z > knuckle, KNUCKLE[1] + (z - knuckle) * LONG, -PALM * 100 + (KNUCKLE[1] + PALM * 100) * z / knuckle)
        return np.stack([x * ACROSS + KNUCKLE[0] * np.clip((z + PALM * 100) / (KNUCKLE[1] + PALM * 100), -0.2, 1), y * ACROSS, z], -1)
    p = bend_fingers(shaped(p), share, {k: shaped(v) for k, v in joints.items()}, lambda f, k, spot, size: unit(THUMB[k] - spot) if f == 1 else around_rod(spot, size, *FINGERS[f], 1 if k else 0.7))
    # The leather goes over nails and creases, and nothing of it is inside of the handle.
    p = smooth(p, faces, 3)
    p += 0.17 * corner_normals(p, faces)
    far = np.hypot(p[:, 0], p[:, 2])
    p[:, [0, 2]] *= np.maximum(1, (HANDLE + 0.07) / far)[:, None]
    return p, faces


def around_wrist(sleeve, hand, far, off, count=18):
    """A ring around the sleeve, whose own rings are given, and around the hand, that far along the arm and that much wider."""
    w = np.arange(count) / count * 2 * np.pi
    line = np.array([[np.interp(far, c[:, 2], c[:, k]) for k in range(2)] for c in sleeve[-6:].transpose(1, 0, 2)])
    middle, slab = line.mean(0), hand[np.abs(hand[:, 2] - far) < 0.5][:, :2]
    size = 0
    for q in (line, slab):
        if len(q) > 8:
            angle, r = np.arctan2(*(q - middle).T[::-1]), np.linalg.norm(q - middle, axis=1)
            order = np.argsort(angle)
            size = np.maximum(size, np.interp(w, angle[order], r[order], period=2 * np.pi))
    return np.c_[middle + np.stack([np.cos(w), np.sin(w)], 1) * (gaussian_filter1d(size, 1, mode="wrap") + off)[:, None], np.full(count, far)]


def glove(sleeve):
    """A closed batting glove and its cuff: meshes with the shares of the bones, in metres. `sleeve` are the rings of the sleeve below, on which the cuff lies."""
    out, lean = [], np.array([[1, 0, 0], [0, np.cos(LEAN), -np.sin(LEAN)], [0, np.sin(LEAN), np.cos(LEAN)]])

    def add(p, faces, normal):
        # The fingers and the knuckles hold the handle, the heel of the hand leans with the wrist.
        hold = ease((p[:, 2] + 6) / 3)[:, None]
        turn_, spin = hats(p[:, 2], [-9.9, -8.8, -7.6, -6.0]) * (1 - hold), lambda v: v * hold + v @ lean * (1 - hold)
        out.append((spin(p) * 0.01, unit(spin(normal)), faces, bones_of(len(p), fore4=turn_[:, 0], wrist1=turn_[:, 1], wrist2=turn_[:, 2], palm=turn_[:, 3], hand=hold[:, 0])))
    p, quads = fist()
    normal = corner_normals(p, quads)
    # Most triangles go where the hand can be seen from while it holds the handle.
    w = np.arange(24) / 24 * 2 * np.pi
    rod = np.concatenate([np.stack([HANDLE * np.cos(w), np.full(24, y), HANDLE * np.sin(w)], 1) for y in (-9, 9)])
    ways = sphere(160)
    seen = sight(p / 100, normal, np.concatenate([p, rod]) / 100, np.concatenate([triangles(quads), triangles(grid_quads(2, 24, True)) + len(p)]), ways, 0.0015, 0.002)
    seen = smooth((seen & (normal @ ways.T > 0.1)).sum(1) / 80, quads, 2)
    a, faces = simplify(p / 100, triangles(quads), FIST, care=0.03 + np.clip(3 * seen, 0, 1))
    add(a * 100, faces, carried(a, p / 100, normal))

    rows = np.array([around_wrist(sleeve, p, *row) for row in CUFF])
    a, normal, quads = tube(rows[1:5], rows[:2], rows[4:])
    add(a, triangles(quads), normal)
    return out


def bare_hand():
    """The hand that throws, holding the ball and after it has let go: corners in centimetres, their normals, triangles, the corners after that."""
    fine, quads, share, joints = left_hand()
    size = lambda v: v * BARE_SIZE - [0, 0, PALM * 100]
    fine, joints = size(fine), {k: size(v) for k, v in joints.items()}

    def loose(f, k, spot, size):
        way = unit(joints[f, k + 2] - joints[f, k + 1])
        if f == 1:
            return unit(way + [0, -0.25, 0.25])
        a = np.radians(EACH[k] * LET_GO[f])
        return unit(np.array([np.cos(a) * way[0] - np.sin(a) * way[2], 0.8 * way[1], np.sin(a) * way[0] + np.cos(a) * way[2]]))
    held = lambda p, share: bend_fingers(p, share, joints, lambda f, k, spot, size: unit(BALL_AT + BALL_GRIP[f][k] - spot))
    # Where the fingers are apart it is clear what belongs together, so the hand gets its triangles there.
    p, faces = simplify(fine / 100, triangles(quads), BARE, care=0.5 + ease((fine[:, 2] - 1) / 4) + 0.6 * (share[:, 1:4].sum(1) > 0.5))
    p = p * 100
    far, near = cKDTree(fine).query(p, 4)
    w = 1 / (far + 0.02) ** 2
    w /= w.sum(1, keepdims=True)
    own = np.einsum("nk,nkb->nb", w, share[near])
    normal = unit(np.einsum("nk,nkj->nj", w, corner_normals(held(fine, share), quads)[near]))
    a = held(p, own) - BALL_AT
    # The pads lie flat on the ball.
    return BALL_AT + a * np.maximum(1, BALL_SIZE / np.linalg.norm(a, axis=1))[:, None], normal, faces, bend_fingers(p, own, joints, loose)


def swell(t, power):
    """A round back: 1 in the middle, 0 at -1 and 1, the higher the power the squarer."""
    return (1 - np.clip(np.abs(t), 0, 1) ** power) ** (1 / power)


def leather(a, b, back, out=0.0):
    """Points of the fielder's glove, on its back or its palm: `a` across from the little finger (0) to the thumb (7), `b` from the heel (0) to the tips (1), `out` centimetres above it."""
    a, b = (np.clip(v, 0, top).astype(float) for v, top in zip(np.broadcast_arrays(a, b), (7, 1)))
    bump = lambda x, wide: np.exp(-(x / wide) ** 2)
    web, finger = (a >= 4) & (a <= 5.7), a < 4
    s, w = np.where(finger, a % 1, (a - 5.7) / 1.3), np.clip((a - 4) / 1.7, 0, 1)
    parted, thin, high = ease((b - 0.2) / 0.36), ease((b - 0.24) / 0.2), PchipInterpolator(ALONG_GLOVE, STALL)(b)
    ridge = np.where(web, 0, swell(2 * s - 1, 2.3))
    # The hand is a single hull. Between the stalls the leather goes down nearly to the sheet, beside the web to the web, on the outside all the way.
    sheet = high * (1 - thin) + 0.8 * thin
    floor = np.where((a < 0.5) | (a > 6.35), 0, np.where(np.abs(a - 4.85) < 1.4, sheet / high, 1 - parted * (0.72 + 0.28 * ease((b - 0.6) / 0.3))))
    up = (1 - parted) * swell(a / 3.5 - 1, 2.6) * high + parted * np.where(web, sheet, (floor + (1 - floor) * ridge) * high)
    # On the palm two pads at the heel and soft ridges along the fingers.
    down = 0.9 * bump(a - 1.3, 1.0) * bump(b - 0.12, 0.13) + 0.9 * bump(a - 5.0, 1.0) * bump(b - 0.14, 0.13) - 0.25 * bump(a - 3.2, 0.35) * bump(b - 0.08, 0.12)
    down = down + parted * ease((b - 0.42) / 0.25) * np.where(web, 0, 0.55 * swell(2 * s - 1, 2.5) - 0.45 * (finger & (a > 0.5)) * bump(np.minimum(s, 1 - s), 0.13))
    # The strips of the web go over and under each other.
    u, v = w * STRIPS[0], (b - WEB) / (1.0 - WEB) * STRIPS[1]
    turned = (np.floor(u) + np.floor(v)) % 2 > 0
    along_, over = np.where(turned, u, v) % 1, np.where(turned, v, u) % 1
    strip = 0.62 * swell(2 * over - 1, 3) * np.cos(np.pi * (along_ - 0.5)) ** 0.8 * (web & (v > 0) & (v < STRIPS[1]) & (u > 0) & (u < STRIPS[0]))
    # The tips are round and stand out, the web hangs between them.
    dome = np.where(web, 0, swell(2 * s - 1, 2))
    far = b * (1 + 0.055 * dome * ease((b - 0.55) / 0.45)) - 0.10 * np.where(web, np.sin(np.pi * w) ** 0.8, 0) * ease((b - 0.5) / 0.5)
    end = swell((np.maximum(b, 0.93) - 0.93) / 0.07, 2.4)
    rows, columns = CubicSpline(ALONG_GLOVE, GLOVE, axis=0), CubicSpline(ACROSS_GLOVE, np.eye(7))
    spot = lambda a, b: np.einsum("...k,...kj->...j", columns(a), rows(b))
    p, n = spot(a, far), -unit(np.cross(spot(a + 2e-3, far) - spot(a - 2e-3, far), spot(a, far + 2e-3) - spot(a, far - 2e-3)))
    if not back:
        return p + n * ((down + strip) * end + out)[..., None]
    # At the wrist the back goes around the hand, further on it stands off square.
    k = ease((b - 0.12) / 0.25)[..., None]
    return p - unit(n * k + np.array([-1, 0, 0]) * (1 - k)) * ((up + strip) * end + out)[..., None]


def cord(line, out, wide, high, across=3, sunk=True):
    """Half a rope along a line on a surface that faces `out`. Its ends sink into that."""
    out, way = unit(out), unit(np.gradient(line, axis=0))
    side, w = unit(np.cross(way, out)), np.linspace(-np.pi / 2, np.pi / 2, across)[None, :, None]
    at = line[:, None] + np.sin(w) * side[:, None] * wide + np.cos(w) * out[:, None] * high
    normal = np.sin(w) * side[:, None] * high + np.cos(w) * out[:, None] * wide
    if sunk:
        for end, sign in ((0, -1), (-1, 1)):
            at[end] -= out[end] * high * 1.4
            normal[end] += sign * way[end] * high
    return at.reshape(-1, 3), unit(normal).reshape(-1, 3), triangles(grid_quads(len(line), across))[:, ::-1]


def fielding_glove():
    """The glove of a fielder: leather from the sheet above, a strap over the wrist with an opening beside it, a lining, a binding, welts and laces.
    Meshes in centimetres and what each is made of."""
    out = []

    def facing(a, b, back):
        n = unit(np.cross(leather(a + 9e-3, b, back) - leather(a - 9e-3, b, back), leather(a, b + 3e-3, back) - leather(a, b - 3e-3, back)))
        return n if back else -n

    def add(a, b, back, stuff="leather", lift=0.0, inside=False, web=False):
        """A piece of the back or of the palm, or what one sees of it from inside. The web ends exactly on the edges of the stalls beside it."""
        p = leather(a, b, back, lift)
        for k, side in ((0, 4 - 1e-6), (-1, 5.7 + 1e-6)) if web else ():
            rows = rim(side) + (1 - rim(side)) * long if back else palm
            p[:, k] = np.stack([np.interp(b[:, k], rows, v) for v in leather(side, rows, back).T], 1)
        q, n = triangles(grid_quads(*a.shape)), facing(a, b, back).reshape(-1, 3)
        q = q[:, ::-1] if back != inside else q
        out.append((p.reshape(-1, 3), -n if inside else n, q, stuff))

    def edge(a, b, back, wide=0.25, stuff="lace", lift=0.0, high=None):
        out.append((*cord(leather(a, b, back, lift), facing(a, b, back), wide, high or wide, 3, stuff != "lace"), stuff))

    def lace(a, b, back):
        """A short piece of lace straight from one point of the leather to another."""
        a, b = np.array(a, float), np.array(b, float)
        p, n = leather(a, b, back), facing(a, b, back)
        way, up = unit(p[1] - p[0]), unit(n[0] + n[1])
        side, ends = 0.23 * np.cross(way, up), [0.5] if np.linalg.norm(p[1] - p[0]) < 1.4 else [0.2, 0.8]
        rows = [p[0] + (p[1] - p[0]) * t + v for t in ends for v in (-side, 0.2 * up, side)]
        k = len(rows)
        out.append((np.array([p[0] - 0.15 * n[0], *rows, p[1] - 0.15 * n[1]]), unit(np.array([up - way] + [v + 0.08 * up for _ in ends for v in (-side, up, side)] + [up + way])),
                    np.array([(0, 2, 1), (0, 3, 2), (k - 2, k - 1, k + 1), (k - 1, k, k + 1)] + [(1, 2, 5), (1, 5, 4), (2, 3, 6), (2, 6, 5)] * (k > 3)), "lace"))
    # The edge of the back over the opening, and that of the strap below it.
    rim, strap = (lambda a: 0.115 + 0.095 * swell(a / 3.5 - 1, 3)), (lambda a: 0.115 - 0.012 * swell(a / 3.5 - 1, 3))
    grid = lambda columns, rows: np.meshgrid(columns, rows)
    above = lambda columns, rows, top=1.0: (np.repeat(columns[None], len(rows), 0), rim(columns) + (top - rim(columns)) * rows[:, None])
    long = np.array([0, 0.09, 0.2, 0.34, 0.5, 0.67, 0.82, 0.92, 0.97, 0.993, 1])
    # On the outside back and palm meet in the same corners.
    palm = np.r_[0, rim(0) + (1 - rim(0)) * long[[0, 2, 3, 4, 5, 6, 8, 10]]]
    s = np.array([0, 0.09, 0.32, 0.68, 0.91, 1])
    for start, wide in ((0, 1), (1, 1), (2, 1), (3, 1), (5.7, 1.3)):
        stall = lambda s: start + wide * np.clip(s, 1e-6, 1 - 1e-6)
        add(*above(stall(s), long), True)
        add(*grid(stall(s), palm), False)
        for side in (0.2, 0.8):
            a = np.full(6, start + wide * side)
            edge(a, rim(a) + (1 - rim(a)) * long[3:9], True, 0.15, "leather", -0.03, 0.2)
    ends = 4 + 1.7 * np.array([0, 0.25, 0.5, 0.75, 1])
    add(*above(ends, np.array([0, 0.35, 0.7, 1]), WEB + 0.03), True, lift=np.array([[0], [0], [0], [-0.12]]), web=True)
    add(*grid(ends, np.r_[palm[:3], 0.36, WEB + 0.03]), False, lift=np.array([[0], [0], [0], [0], [-0.12]]), web=True)
    for back, spots in ((True, [0.1, 0.5, 0.9]), (False, [0.2, 0.8])):
        columns, rows = (np.r_[0, ((np.arange(n)[:, None] + spots) / n).ravel(), 1] for n in STRIPS)
        add(*grid(4 + 1.7 * columns, WEB + (1 - WEB) * rows), back, web=True)
    # The roll along the top of the web, from fingertip to thumb.
    w = np.linspace(4.02, 5.68, 6)
    top = leather(w, 1.0, True)
    way = unit(top[3] - leather(w[3], 0.7, True))
    top = top - 0.25 * way
    top = np.concatenate([[1.6 * top[0] - 0.6 * top[1]], top, [1.6 * top[-1] - 0.6 * top[-2]]])
    out.append((*cord(top, np.repeat(way[None], 8, 0), 0.62, 0.45, 4), "leather"))
    c = 7 * np.array([0, 0.03, 0.1, 0.2, 0.35, 0.5, 0.65, 0.8, 0.9, 0.97, 1])
    add(np.repeat(c[None], 3, 0), np.array([[0], [0.5], [1]]) * strap(c), True, lift=0.35)
    add(*grid(c, np.array([0, 0.18, 0.36])), False, "lace", np.array([[0], [-0.35], [-0.35]]), True)
    add(*above(c, np.array([0, 1]), 0.36), True, "lace", np.array([[0], [-0.5]]), True)
    # Nobody looks through between the two.
    out.append((np.concatenate([leather(c, 0.36, True, -0.5), leather(c, 0.36, False, -0.35)]), np.tile([0, 0, -1.0], (2 * len(c), 1)), triangles(grid_quads(2, len(c))), "lace"))
    add(np.repeat(c[None], 2, 0), np.array([[0], [1]]) * strap(c), True, "lace", 0.27, True)
    for b, back, lift in ((rim(c), True, 0), (strap(c), True, 0.33), (0 * c, True, 0.30), (0 * c, False, 0)):
        edge(c, b, back, lift=lift)
    for k in (1, 2, 3):
        for b in (0.8, 0.9):
            lace((k - 0.3, k + 0.3), (b, b), True)
        lace((k - 0.26, k + 0.26), (0.93, 0.93), False)
    for b in np.linspace(0.48, 0.92, 5):
        for back in (True, False):
            lace((3.82, 4.14), (b, b - 0.012), back)
            lace((5.58, 5.98), (b - 0.012, b), back)
    for a in (0.9, 1.9, 2.9, 3.9, 4.9, 5.9):
        lace((a - 0.28, a + 0.28), (0.055, 0.055), False)
    for b in (0.32, 0.46, 0.6, 0.74):
        lace((0.02, 0.02), (b, b + 0.06), False)
        lace((6.97, 6.97), (b, b + 0.06), False)
    return out


def cap():
    """A cap of six panels with its button and its brim, half of it from the front around the left side to the back."""
    low, tall, panel = HEAD + 0.028, 0.119, np.pi / 3
    top, line = low + tall, lambda w: curve(np.radians([0, 30, 60, 85, 110, 140, 180]), HEAD + np.array([0.053, 0.051, 0.0445, 0.0385, 0.03, 0.017, 0.011]), w)

    def cloth(w, y, off=0.0):
        t, s, c = np.clip((y - low) / tall, 0, 1), np.sin(w), np.cos(w)
        round_ = lambda p, q: (1 - t ** p) ** (1 / q)
        # The panels are drawn in where they are sewn together.
        seam = np.abs((w / panel + 0.5) % 1 - 0.5) * panel * 0.09
        off = off - 0.0017 * np.exp(-(seam / 0.0024) ** 2) * np.minimum(1, (1 - t) * 6)
        deep = np.where(c > 0, 0.1115 * round_(3.1, 1.95), 0.1085 * round_(2.2, 2.0))
        return np.stack([(0.085 * round_(2.4, 2.1) + off) * np.sign(s) * np.abs(s) ** 0.94, y, 0.0055 + (deep + off) * np.sign(c) * np.abs(c) ** 0.94], -1)
    ways = np.r_[0, ((np.arange(3)[:, None] + [0.024, 0.25, 0.5, 0.75, 0.976]) * panel).ravel(), np.pi]
    fall = [top - (top - line(w)) * (1 - np.cos(np.linspace(0, np.pi / 2, 60))) for w in ways]
    shell = np.array([along(cloth(np.full(60, w), y), np.linspace(0, 1, 9) ** 0.95) for w, y in zip(ways, fall)]).transpose(1, 0, 2)
    down, around, edge = np.minimum(shell[..., 1], top - 2e-5), np.tile(ways, (9, 1)), line(ways)
    normal = unit(np.cross(cloth(around, down - 6e-4) - cloth(around, down + 1e-5), cloth(around + 4e-3, down) - cloth(around - 4e-3, down)))
    normal[0] = [0, 1, 0]
    crown = sheets(shell, np.stack([shell[-1], cloth(ways, edge + 0.004, -0.0085)]))
    crown[1][:down.size] = normal.reshape(-1, 3)
    w = np.linspace(0, np.pi, 6)
    button = sheets(np.stack([np.stack([r * np.sin(w), np.full(6, top + y), 0.0055 + r * np.cos(w)], 1) for r, y in ((0, 0.0042), (0.0055, 0.0032), (0.0084, -0.001))]))
    # The brim bends down to both sides and runs out into the crown.
    w = np.radians(np.linspace(0, 62, 10))
    root, far = cloth(w, line(w) + 0.004, -0.004), np.cos(w / w[-1] * np.pi / 2) ** 0.62
    out = unit(np.stack([0.3 * np.sin(w), 0 * w, 1 + 0 * w], 1))
    brim = lambda s, drop: root + out * (0.072 * far * s)[:, None] - np.stack([0 * w, 0.0145 * s * far + 0.021 * (root[:, 0] / 0.0735) ** 2 * s * far ** 0.8 + drop, 0 * w], 1)
    brim = sheets(np.stack([brim(s, 0) for s in (0, 0.45, 0.93)] + [brim(1, 0.0008)]), np.stack([brim(1, 0.0008), brim(0.985, 0.0032), brim(-0.03, 0.0036)]))
    return [(at, n, triangles(q)) for at, n, q in (crown, button, brim)], line


def helmet(skull):
    """The shell with a flap over each ear, its rim, the pads that close it toward the skull, the brim. Grids from the front around the left side to the back, from the top down."""
    y0 = HEAD + 0.03
    ways = np.radians([0, 8, 16, 24, 32, 40, 47, 53, 58, 62, 66, 70, 75, 81, 88, 95, 102, 109, 117, 126, 136, 147, 158, 169, 180])
    edge = lambda w: curve(np.radians([0, 32, 48, 56, 61, 65, 70, 78, 88, 98, 108, 118, 132, 150, 180]), HEAD + np.array([0.052, 0.050, 0.044, 0.032, 0.010, -0.026, -0.054, -0.066, -0.069, -0.066, -0.054, -0.040, -0.031, -0.029, -0.029]), w)

    def shell(w, y, off=0.0):
        t = (y - y0) / 0.118
        wide = np.where(t > 0, (1 - np.clip(t, 0, 1) ** 2.45) ** (1 / 2.3), 1 - 0.13 * np.clip(-t, 0, 2) ** 1.5)
        s, c = np.sin(w), np.cos(w)
        depth = np.where(c > 0, 0.119, 0.124 - 0.022 * np.clip(-t, 0, 1) ** 1.5)
        return np.stack([(0.0965 * wide + off) * np.sign(s) * np.abs(s) ** 0.92, y, 0.005 + (depth * wide + off) * np.sign(c) * np.abs(c) ** 0.92], -1)

    # Rings around the dome down to the brow, then rows that only the flap and the back need. In front they fall together.
    brow, columns = HEAD + 0.0525, []
    for w in ways:
        last = edge(w) if brow - edge(w) < 0.004 else brow
        dome = y0 + 0.118 * np.cos(np.linspace(0, np.arccos((last - y0) / 0.118), 99))
        columns.append(np.concatenate([along(shell(np.full(99, w), dome), np.linspace(0, 1, 9) ** 0.95), shell(np.full(4, w), last + (edge(w) - last) * np.array([0.3, 0.58, 0.82, 1]))]))
    outer = np.array(columns).transpose(1, 0, 2)
    outer[0] = [0, y0 + 0.118, 0.005]
    # The triangles follow the edge, but the light sees one smooth shell.
    down, facing = np.array(columns)[:, :, 1].T, np.tile(ways, (len(outer), 1))
    smooth_ = unit(np.cross(shell(facing, down - 5e-4) - shell(facing, down + 5e-4), shell(facing + 1e-3, down) - shell(facing - 1e-3, down)))
    smooth_[:2] = unit(outer[:2] - [0, y0 - 0.02, 0.005])
    low = np.array([edge(w) for w in ways])

    def pad(y, gap):
        """A ring that far from the skin, but always inside of the shell."""
        near = np.abs(skull[:, 1] - y[:, None]) < 0.012
        angle = np.arctan2(skull[:, 0], skull[:, 2] - 0.005)
        far = np.hypot(skull[:, 0], skull[:, 2] - 0.005)
        skin = np.array([far[near[k] & (np.abs(angle - w) < 0.16)].max(initial=0.05) for k, w in enumerate(ways)])
        rim = shell(ways, y) - [0, 0, 0.005]
        wide = np.hypot(rim[:, 0], rim[:, 2])
        r = gaussian_filter1d(np.minimum(skin + gap, wide - 0.008), 1, mode="nearest")
        return np.stack([r * rim[:, 0] / wide, y, 0.005 + r * rim[:, 2] / wide], 1)
    lip = np.stack([outer[-1], shell(ways, low - 0.0025, -0.003), shell(ways, low - 0.0005, -0.0075)])
    lining = np.stack([shell(ways, low - 0.0005, -0.0075), pad(low + 0.007, 0.002), pad(low + 0.03, -0.014)])
    w = np.radians(np.linspace(0, 59, 11))
    root, far = shell(w, edge(w) + 0.006 + 0.004 * (w / w[-1]) ** 2, -0.007), np.cos(w / w[-1] * np.pi / 2) ** 0.75
    out = unit(np.stack([0.42 * np.sin(w), 0 * w, 1 + 0 * w], 1))
    visor = lambda s, drop: root + out * (0.070 * far * s)[:, None] + np.stack([0 * w, -0.013 * s * far - 0.016 * (root[:, 0] / 0.09) ** 2 * s * far - drop, 0 * w], 1)
    top = np.stack([visor(s, 0) for s in (0, 0.34, 0.68, 0.93)] + [visor(1, 0.0018)])
    bottom = np.stack([visor(1, 0.0018), visor(0.92, 0.0050), visor(-0.02, 0.0062)])
    parts, start = [], 0
    for at, normal, quads in (sheets(outer, lip, lining), sheets(top, bottom)):
        parts.append((at, normal, quads + start))
        start += len(at)
    at, normal, quads = (np.concatenate([p[k] for p in parts]) for k in range(3))
    normal[:smooth_[..., 0].size] = smooth_.reshape(-1, 3)
    # The opening over the ear, on the triangles of the shell.
    r = np.linspace(0, 2 * np.pi, 13)[:-1]
    y, z = np.r_[0, 0.0115 * np.sin(r)] + HEAD - 0.012, np.r_[0, 0.0115 * np.cos(r)] + 0.004
    side = outer[outer[..., 0] > 0.06]
    hole = np.stack([LinearNDInterpolator(side[:, [1, 2]], side[:, 0])(y, z) + 0.0004, y, z], 1)
    return (at, normal, quads), (hole, unit(np.c_[np.full(13, 0.6), -np.r_[0, np.sin(r)], -np.r_[0, np.cos(r)]]), np.array([[0, 1 + (i + 1) % 12, 1 + i] for i in range(12)]))


FOREARM = 18


def forearm(points, parts, rest, joints, mats, rows=14, columns=FOREARM):
    """A tight sleeve from above the elbow into the glove, as a grid of rings, with its shares of the parts."""
    arm, fore = unit(rest["elbow"] - rest["shoulder"]), unit(rest["wrist"] - rest["elbow"])
    side = unit(np.cross(arm, fore))
    path = np.linspace(-0.36 * UPPER, FORE + 0.012, 60)
    rings = []
    for s in path:
        axis, origin = (arm if s < 0 else fore), rest["elbow"]
        ahead = np.cross(axis, side)
        pick = parts[:, 3] + parts[:, 4] > 0.5 if s < FORE - 0.02 else parts[:, 4] > 0.35
        local = points[pick] - origin
        local = np.stack([local @ ahead, local @ axis, local @ side], 1)
        ring = level(local, min(s, FORE - 0.018), 0.0025, 0.012)
        ring = along(np.r_[ring, ring[:1]], np.arange(columns) / columns)
        # The muscle is fullest a quarter of the way down, the wrist is flat and as wide as the hand that holds the handle.
        w, t = np.arange(columns) / columns * 2 * np.pi, s / FORE
        ring = ring * (1 + 0.05 * np.exp(-((t - 0.15) / 0.2) ** 2))
        ring += (np.stack([0.0285 * np.sin(w), 0.0210 * np.cos(w)], 1) - ring) * np.clip((t - 0.12) / 0.78, 0, 1)
        rings.append(origin + ring[:, [0]] * ahead + s * axis + ring[:, [1]] * side)
    rings = gaussian_filter1d(np.array(rings), 2.2, 0, mode="nearest")
    want = np.concatenate([np.linspace(path[0], -0.055, rows - 12), np.linspace(-0.035, 0.05, 6), np.linspace(0.077, path[-1], 6)])
    rings = np.array([[[np.interp(s, path, rings[:, c, k]) for k in range(3)] for c in range(columns)] for s in want])
    # Its ends draw back from the sleeve of the jersey and from the glove.
    for i, tight in ((0, 0.35), (1, 0.12), (-1, 0.5), (-2, 0.1)):
        rings[i] += tight * (rings[i].mean(0) - rings[i])
    share = np.clip((want + 0.075) / 0.15, 0, 1)
    share = np.repeat(share * share * (3 - 2 * share), columns)
    a, b = mats[PARTS.index("upper")][:, :3], mats[PARTS.index("fore")][:, :3]
    half = Rotation.from_rotvec(Rotation.from_matrix(b @ a.T).as_rotvec() / 2).as_matrix() @ a
    p = rings.reshape(-1, 3) - rest["elbow"]
    blend = np.einsum("nv,nij->vij", np.stack([(1 - share) ** 2, 2 * share * (1 - share), share ** 2]), np.stack([a, half, b]))
    # Halfway between bending the straight arm and an arm that is straight again when it is unbent.
    at = joints["elbow"] + (np.einsum("vij,vj->vi", blend, p) + np.linalg.solve(blend.transpose(0, 2, 1), p[..., None])[..., 0]) / 2
    # In the bend the rings would run through each other, so there they are evened out.
    grid = at.reshape(rows, columns, 3)
    around, inner = grid - grid.mean(1, keepdims=True), unit((joints["shoulder"] + joints["wrist"]) / 2 - joints["elbow"])
    near = ease(around @ inner / 0.04 + 0.3) * np.exp(-(want / 0.07) ** 2)[:, None]
    at = (grid + (gaussian_filter1d(grid, 2, 0, mode="nearest") - grid) * near[..., None]).reshape(-1, 3)
    # On the outside the point of the elbow, at the end of the bone of the fore arm.
    point = joints["elbow"] - 0.036 * inner - 0.012 * unit(joints["wrist"] - joints["elbow"])
    at -= 0.011 * np.exp(-((at - point) ** 2).sum(1) / 0.029 ** 2)[:, None] * inner
    out = np.zeros((len(at), len(PARTS)))
    out[:, 3], out[:, 4] = 1 - share, share
    quads = grid_quads(rows, columns, True)
    if np.einsum("ij,ij->i", corner_normals(at, quads), at - np.repeat(at.reshape(rows, columns, 3).mean(1), columns, 0)).mean() < 0:
        quads = quads[:, ::-1]
    return at, corner_normals(at, quads), quads, out


# Along the left shoe from the ankle, in metres: half width of the sole, how far its middle lies to the outside.
SOLE = np.array([[-0.0915, 0, 0], [-0.0885, 0.0145, 0], [-0.081, 0.0245, 0], [-0.068, 0.0310, 0], [-0.045, 0.0345, 0], [-0.01, 0.034, 0.002], [0.03, 0.0355, 0.004], [0.075, 0.0435, 0.004], [0.115, 0.0495, 0.002],
                 [0.15, 0.0485, -0.002], [0.178, 0.0435, -0.0055], [0.197, 0.0365, -0.0085], [0.209, 0.0275, -0.0105], [0.2165, 0.0155, -0.0120], [0.2190, 0, -0.0125]])
# Where the shoe rolls: the ball of the foot and half the length of the arc, as ROLL in athlete.ts.
BALL, ROLL = 6.7 * S, 2.5 * S


def rolled(z):
    """Shares of the bones of a foot along the shoe."""
    return bones_of(len(z), **dict(zip(("foot", "toe1", "toe2", "toe"), hats(z, BALL + ROLL * np.array([-1, -1 / 3, 1 / 3, 1])).T)))


def shoe(columns=36):
    """A low shoe on the ground, the ankle above the origin: sole, upper, laces with the tongue. Rings of points from the heel over the outside to the toe and back."""
    z = np.concatenate([np.linspace(SOLE[0, 0], SOLE[1, 0], 12)[:-1], np.linspace(SOLE[1, 0], SOLE[-2, 0], 200), np.linspace(SOLE[-2, 0], SOLE[-1, 0], 12)[1:]])
    wide = np.sqrt(np.maximum(0, np.interp(z, SOLE[:, 0], SOLE[:, 1] ** 2)))
    wide[12:-12] = curve(SOLE[1:-1, 0], SOLE[1:-1, 1], z[12:-12])
    lean = curve(SOLE[:, 0], SOLE[:, 2], z)
    line = np.concatenate([np.stack([lean + wide, z], 1), np.stack([lean - wide, z], 1)[-2:0:-1]])
    line = np.r_[line, line[:1]]
    ring = along(line, np.arange(columns) / columns)
    tangent = unit(np.roll(ring, -1, 0) - np.roll(ring, 1, 0))
    outward = np.stack([tangent[:, 1], -tangent[:, 0]], 1)
    z = ring[:, 1]
    thick = curve([-0.092, -0.03, 0.05, 0.11, 0.217], [0.031, 0.028, 0.022, 0.019, 0.018], z)
    rise = 0.013 * np.clip((z - 0.13) / 0.087, 0, 1) ** 2 + 0.005 * np.clip((-z - 0.06) / 0.032, 0, 1) ** 2
    loop = lambda out, y: np.stack([ring[:, 0] + outward[:, 0] * out, y, ring[:, 1] + outward[:, 1] * out], 1)
    # From the ground up: the sole, a layer above it, the ledge on which the upper stands.
    a, an, aq = tube(np.stack([loop(-0.0024, rise), loop(0.0026, rise + thick * 0.45), loop(0.0016, rise + thick * 0.95), loop(-0.0050, rise + thick + 0.0006)]))
    cap = np.array([[i, (columns - i) % columns, columns - i - 1, i + 1] for i in range(columns // 2)])
    cap = cap[:, ::-1] if np.cross(a[cap[4, 2]] - a[cap[4, 0]], a[cap[4, 3]] - a[cap[4, 1]])[1] > 0 else cap
    layer = np.array(["sole"] * columns + ["shirt"] * (2 * columns) + ["sole"] * len(cap))
    # The upper: around the heel it ends at the collar, further in front its two sides meet on the ridge over the instep.
    crest = lambda v: curve([-0.075, -0.05, 0.0, 0.03, 0.05, 0.075, 0.1, 0.13, 0.16, 0.185, 0.2], [0.099, 0.094, 0.083, 0.094, 0.099, 0.0885, 0.0755, 0.0655, 0.0595, 0.0535, 0.047], v)
    ridge = np.interp(z, [-0.092, -0.06, 0.03, 0.12, 0.219], [-0.077, -0.052, 0.035, 0.118, 0.197])
    collar = 0.0315 * np.sqrt(np.clip(1 - ((ridge + 0.018) / 0.0625) ** 2, 0, 1)) * np.sign(outward[:, 0])
    middle = np.interp(ridge, SOLE[:, 0], SOLE[:, 2]) - 0.004 * np.clip(ridge / 0.1, 0, 1)
    start, end = loop(-0.0036, rise + thick - 0.001), np.stack([middle + collar, crest(ridge), ridge], 1)
    rows = []
    for u in np.linspace(0, np.pi / 2, 6)[:-1]:
        c, s_ = np.cos(u) ** 0.66, np.sin(u) ** 0.9
        rows.append(np.stack([end[:, 0] + (start[:, 0] - end[:, 0]) * c, start[:, 1] + (end[:, 1] - start[:, 1]) * s_, z + (ridge - z) * np.sin(u) ** 1.6], 1))
    rows.append(end)
    # The collar is padded and turns down into the shoe.
    inner = end * [1, 1, 1]
    inner[:, 0] = middle + collar * 0.4
    inner[:, 1] -= 0.013 * (np.abs(collar) > 1e-6)
    b, bn, bq = tube(np.array(rows + [inner]))
    # Bars of lace across the tongue.
    bars = []
    for v in np.linspace(0.062, 0.128, 5):
        half, tip = 0.0165, np.interp(v, SOLE[:, 0], SOLE[:, 2]) - 0.004
        x = np.array([-1, -0.5, 0.5, 1]) * half
        far, near = cKDTree(b[:-columns][:, [0, 2]]).query(np.stack([tip + x, np.full(4, v)], 1), 4)
        share = 1 / (far + 1e-3) ** 2
        y = (share * b[near, 1]).sum(1) / share.sum(1)
        bars.append([np.stack([tip + x, y + up_, np.full(4, v + d)], 1) for d, up_ in ((0.0046, -0.001), (0, 0.0044), (-0.0046, -0.001))])
    meshes = [sheets(np.array(bar)) for bar in bars]
    laces = [np.concatenate([m_[0] for m_ in meshes]), np.concatenate([m_[1] for m_ in meshes]), np.concatenate([m_[2] + 12 * i for i, m_ in enumerate(meshes)])]
    if laces[1][:, 1].sum() < 0:
        laces = [laces[0], -laces[1], laces[2][:, ::-1]]
    return (a, an, np.concatenate([aq, cap]), layer), (b, bn, bq), laces


def lines(at, normals, keys, wanted):
    """Corners of a sheet by row, column and part; between two of them if the row or the column is not whole."""
    where = {k: i for i, k in enumerate(zip(*(k.tolist() for k in keys)))}
    p, n = [], []
    for r, c, *part in wanted:
        spots = [((1 - abs(r - i)) * (1 - abs(c - j)), where.get((i, j, *part))) for i in {int(np.floor(r)), int(np.ceil(r))} for j in {int(np.floor(c)), int(np.ceil(c))}]
        spots = [(w, i) for w, i in spots if i is not None]
        whole = sum(w for w, _ in spots)
        p.append(sum(w * at[i] for w, i in spots) / whole)
        n.append(sum(w * normals[i] for w, i in spots) / whole)
    return np.array(p), unit(np.array(n))


def lining(at, normal, ring, inner, deep=0.004):
    """A hem has a thickness: a strip from its edge back into the inside, along `inner`, the cloth above the edge."""
    n, start, far = len(ring), len(at), inner - normal[ring] * deep
    # The first ring stands for the edge itself, but faces down along the cloth.
    faces = [[start + i, start + n + i, start + n + (i + 1) % n, start + (i + 1) % n] for i in range(n)]
    # Behind it a lid closes the inside, so nobody looks through the cloth. The limb passes through the lid.
    faces += [[start + n + i, start + 2 * n, start + n + (i + 1) % n, start + n + (i + 1) % n] for i in range(n)]
    down = unit(at[ring].mean(0) - inner.mean(0))[None]
    return np.concatenate([at, at[ring] - normal[ring] * 0.001, far, far.mean(0)[None]]), np.concatenate([normal, unit(at[ring] - inner), -normal[ring], down]), np.array(faces)


def ease(t):
    t = np.clip(t, 0, 1)
    return t * t * (3 - 2 * t)


def bones_of(rows, **shares):
    out = np.zeros((rows, len(BONES)))
    for name, share in shares.items():
        out[:, BONES.index(name)] = share
    return out / out.sum(1, keepdims=True)


def build():
    """All pieces of the left half in the stance, the joints there, and how the hand holds the handle."""
    at, quads, parts, rest = body()
    joints, mats = stance(rest)
    rows = dense(quads)
    share, points = parts[rows].mean(1), at[rows].mean(1)
    sole, upper, laces = shoe()
    foot = PARTS.index("foot")
    ground = rest["ankle"] - [0, ANKLE, 0]
    # The clothes fall over the shoe, not over the bare foot.
    bare = share[:, foot] < 0.5
    boot, boot_normals = (v[dense(upper[2])].mean(1) for v in upper[:2])
    boot, boot_normals = boot + ground, unit(boot_normals)

    def skin(m, belt=0.0):
        p = bent(at, parts, m)
        n = unit(corner_normals(p, quads)[rows].mean(1))
        p = p[rows].mean(1) + n * (belt * np.clip(1.5 - np.abs(points[:, 1:2] - WAIST) / 0.02, 0, 1))
        return np.concatenate([p[bare], boot @ m[foot, :, :3].T + m[foot, :, 3]]), np.concatenate([n[bare], boot_normals @ m[foot, :, :3].T])

    # The body as the clothes are laid on it, standing.
    standing, facing = skin(stance(rest, 0)[1])[0], unit(corner_normals(at, quads)[rows].mean(1))
    way = [stance(rest, (1 - np.cos(np.pi * i / 60)) / 2)[1] for i in range(61)]
    skinned = np.concatenate([share[bare], np.tile(np.eye(len(PARTS))[foot], (len(boot), 1))])
    near = lambda p, body_, k: skinned[cKDTree(body_).query(p, k)[1]].mean(1)
    pieces = []

    def add(p, n, faces, stuff, bones, when=ALL, give=0.0, loose=None):
        pieces.append(Piece(p, n, faces, stuff, bones, when, give, loose))
        return pieces[-1]

    def cloth(p, n, q, stuff, times=6, give=0.0, change=lambda s: None):
        s = smooth(near(p, final, 16), q, times)
        change(s)
        piece = add(p, n, triangles(q), np.concatenate([stuff, stuff]), rig(p, s, joints), ALL, give)
        # Less light gets into the valley of a fold than onto its ridge.
        piece.deep = np.einsum("ij,ij->i", smooth(piece.at, piece.faces, 5) - piece.at, piece.normal)
        return s

    final = skin(mats)[0]

    # Trousers, with a stripe down the outer seam.
    x, fq, *keys = trousers(points, share)
    length = lambda p, d: 1 + np.abs(d[:, 1]) * np.interp(p[:, 1], [0.15, 0.4, 0.62, 0.9, 1.02], [0.0, 0.035, 0.05, 0.06, 0.0]) + (1 - np.abs(d[:, 1])) * np.interp(p[:, 1], [0.1, 0.5, 0.9, 1.05], [0.0, 0.02, 0.02, 0.0])
    x = drape(x, fq, skin, near(x, standing, 12), way, np.flatnonzero(keys[0] == 0), 0.08, length, bend=np.full(len(x), 0.1))
    # The seat hangs from one side to the other and does not follow what lies between.
    for row_ in range(1, 20):
        ring = np.flatnonzero((keys[0] == row_) & (keys[1] >= 24) & (keys[1] <= 48))
        z = x[ring, 2].copy()
        for _ in range(300):
            z[1:-1] = np.minimum(z[1:-1], z[:-2] + (z[2:] - z[:-2]) * (x[ring[1:-1], 0] - x[ring[:-2], 0]) / np.minimum(-1e-6, x[ring[2:], 0] - x[ring[:-2], 0]))
            z[-1] = min(z[-1], z[-2])
        x[ring, 2] += 0.85 * (z - x[ring, 2]) * min(1, (20 - row_) / 5)
    x = relax(x, fq, (keys[0] == 0) | (keys[0] == keys[0].max()), 2)
    x = creases(x, corner_normals(x, fq), np.stack([keys[1] * 1.05, keys[0] * 1.27], 1), TROUSER_FOLDS)
    x = hem(x, keys, joints, mats[foot])
    n = corner_normals(x, fq)
    _, q, r, c = trousers(points, share, 1)
    p, pn = lines(x, n, keys, zip(2 * r, np.where(c == 12, 23.55, 2 * c)))
    seam = np.flatnonzero(c == 12)
    twin = np.full(len(p), -1)
    twin[seam] = len(p) + np.arange(len(seam))
    right = (c[q] == 13).any(1)
    q[right] = np.where(twin[q[right]] >= 0, twin[q[right]], q[right])
    p2, n2 = lines(x, n, keys, [(2 * v, 24.45) for v in r[seam]])
    # The stripe is as wide everywhere.
    middle, across = (p[seam] + p2) / 2, 0.0033 * unit(p2 - p[seam])
    p[seam], p2 = middle - across, middle + across
    p, pn = np.concatenate([p, p2]), np.concatenate([pn, n2])
    stripe = np.array([[a, b, twin[b], twin[a]] for a, b in zip(seam, seam[1:])])
    # The edge is turned in.
    edge = np.flatnonzero(r == r.max())
    edge = np.r_[edge[c[edge] <= 12], twin[seam[-1]], edge[c[edge] > 12]]
    start, center = len(p), p[edge].mean(0)
    p, pn = np.concatenate([p, p[edge] + 0.35 * (center - p[edge]) + 0.02 * unit(joints["knee"] - joints["ankle"])]), np.concatenate([pn, unit(center - p[edge])])
    inner = np.array([[edge[i], start + i, start + (i + 1) % len(edge), edge[(i + 1) % len(edge)]] for i in range(len(edge))])
    q = np.concatenate([q, inner, stripe])
    stuff = np.array(["trousers"] * (len(q) - len(stripe)) + ["trim"] * len(stripe))

    def hang(s):
        # Below the belt nothing follows the legs yet.
        legs = s[:, 6:] * (1 - ease((WAIST - 0.012 - p[:, 1]) / 0.07))[:, None]
        s[:, 0] += legs.sum(1)
        s[:, 6:] -= legs
        # The legs hang from the shin and slide over the shoe, which takes the hem along halfway.
        spot = p - joints["ankle"]
        share_ = 0.7 * ease((0.05 - spot @ unit(joints["knee"] - joints["ankle"])) / 0.09)
        low = s[:, 7] + s[:, foot]
        s[:, 7], s[:, foot] = low * (1 - share_), low * share_
    give = 0.5 * ease((WAIST - p[:, 1]) / 0.06)
    give[start:start + len(edge)] = 0
    cloth(p, pn, q, stuff, 6, give, hang)

    # Belt with its buckle and the loops of the trousers.
    ring = along(x[keys[0] == 0], np.linspace(0, 1, 19))
    ring[:, 1] = WAIST
    out = unit(np.gradient(ring, axis=0) @ np.array([[0, 0, 1.0], [0, 0, 0], [-1.0, 0, 0]]))
    out *= np.sign(np.einsum("ij,ij->i", out, ring * [1, 0, 1]))[:, None]
    band = lambda far, y: ring + out * far + [0, y, 0]
    waist = lambda p_: rig(p_, np.tile(np.eye(len(PARTS))[0], (len(p_), 1)), joints)
    a, an, aq = sheets(np.stack([band(-0.002, 0.0200), band(0.0056, 0.0182), band(0.0092, -0.0182), band(-0.002, -0.0200)]))
    add(a, an, triangles(aq), "belt", waist(a))
    front = ring[0, 2] + 0.0092

    def slab(half, y, z, bevel, thick):
        """The left half of a plate on the middle of the belt."""
        line = lambda in_, z_: np.array([[max(0, u * (half - in_)), v * (y - in_), 0] for u, v in ((0, 1), (0.82, 1), (1, 0.8), (1, -0.8), (0.82, -1), (0, -1))]) + [0, WAIST, z_]
        lid = np.concatenate([line(bevel, z + thick)[:3], line(bevel, z + thick)[[5, 4, 3]]]).reshape(2, 3, 3)
        return sheets(np.stack([line(0, z - 0.004), line(0, z + thick - bevel)]), np.stack([line(0, z + thick - bevel), line(bevel, z + thick)]), lid, flip=False)
    b, bn, bq = slab(0.025, 0.0225, front, 0.0025, 0.0045)
    if bn[-1, 2] < 0:
        bn = -bn
    bq = np.array([v if np.cross(b[v[2]] - b[v[0]], b[v[3]] - b[v[1]]) @ bn[v].sum(0) > 0 else v[::-1] for v in bq])
    add(b, bn, triangles(bq), "shirt", waist(b))
    for spot in (0.2, 0.5, 0.8):
        i = spot * 18
        c0, c1 = (np.array([np.interp(i + d, np.arange(19), ring[:, k]) for k in range(3)]) for d in (-0.22, 0.22))
        o = unit(np.array([np.interp(i, np.arange(19), out[:, k]) for k in range(3)]))
        strip = lambda far, y: np.stack([c0, c1]) + o * far + [0, y, 0]
        g, gn, gq = sheets(np.stack([strip(0.001, 0.019), strip(0.0092, 0.0155), strip(0.0114, -0.02), strip(0.001, -0.026)]))
        add(g, gn, triangles(gq), "trousers", waist(g))

    # Jersey with a trimmed sleeve.
    x, fq, *keys = jersey(points, facing, share, rest)

    def longer(p, d):
        arm = np.clip((p[:, 0] - 0.2) / 0.08, 0, 1)
        high = np.abs(d[:, 1])
        # It hangs over the belt in front and on the sides, hardly at the small of the back.
        blouse = np.interp(p[:, 2], [-0.09, -0.02, 0.05], [0.3, 1.1, 1.1])
        return 1 + (1 - arm) * (high * np.interp(p[:, 1], [1.08, 1.12, 1.25, 1.32], [0.13, 0.13, 0.08, 0.0]) * blouse + (1 - high) * np.interp(p[:, 1], [1.08, 1.12, 1.3, 1.4], [0.03, 0.07, 0.03, 0.0]))
    top = keys[0][keys[2] == 1].max()
    throat = (keys[0] == top) & np.isin(keys[2], [1, 2]) & (np.minimum(keys[1], 56 - keys[1]) <= 8)
    x = drape(x, fq, lambda m: skin(m, 0.008), near(x, standing, 16), way, np.flatnonzero((keys[2] == 0) & (keys[0] == 0) | throat), 0.07, longer, bend=np.full(len(x), 0.04))
    x = relax(x, fq, (keys[2] == 0) & (keys[0] == 0) | throat | (keys[2] == 3) & (keys[0] == 22), 3)
    # The drape hangs from a raised arm. The sleeve keeps only part of that, so that it does not stand off a hanging one.
    way_ = unit(joints["elbow"] - joints["shoulder"])
    off = x - joints["shoulder"]
    off -= np.outer(off @ way_, way_)
    far = np.linalg.norm(off, axis=1)
    x -= off * ((1 - np.minimum(1, (0.066 + 0.4 * (far - 0.066)) / np.maximum(far, 1e-6))) * (keys[2] == 3) * ease(keys[0] / 16) * (far > 0.066))[:, None]
    # Under the arm it lies smooth: what is crumpled here turns into rags when the arm comes down.
    pit = np.linalg.norm(x - x[(keys[2] == 0) & (keys[0] == 26) & (np.abs(keys[1] - 28) <= 4)].mean(0), axis=1)
    x += (smooth(x, fq, 40) - x) * ease((0.13 - pit) / 0.08)[:, None]
    high = np.where(keys[0] < 26, keys[0] * 0.81, 21 + (keys[0] - 26) * 1.13)
    bumped = creases(x, corner_normals(x, fq), np.stack([keys[1] * 0.86, high], 1), JERSEY_FOLDS)
    x += (bumped - x) * (ease(keys[0] / 5) * (keys[2] < 3) * ease((44 - keys[0]) / 8))[:, None]
    # Its lower edge lies on the belt, and what hangs above stays clear of that.
    belt_, away = along(ring, np.linspace(0, 1, 400)), along(out, np.linspace(0, 1, 400))
    low = np.flatnonzero((keys[2] == 0) & (keys[0] <= 8))
    spot = cKDTree(belt_[:, [0, 2]]).query(x[low][:, [0, 2]])[1]
    free = np.einsum("ij,ij->i", x[low] - belt_[spot], away[spot])
    x[low] += away[spot] * np.maximum(0, 0.0114 * (1 - ease((keys[0][low] - 3.5) / 5)) - free)[:, None]
    rim = keys[0][low] == 0
    x[low[rim]] = belt_[spot[rim]] + away[spot[rim]] * 0.0088 + [0, 0.0160, 0]
    x[np.flatnonzero((keys[2] == 0) & np.isin(keys[1], [0, 56])), 0] = 0
    n = corner_normals(x, fq)
    _, q, r, c, part = jersey(points, facing, share, rest, 1, ROWS)
    last, top = (part == 3) & (r == 11), 13 + ROWS
    # Around the hole for the sleeve its columns are the rows of the front, the columns under the arm, the rows of the back.
    around = np.where(c < ROWS, YOKE - yoke(ROWS - c), np.where(c <= ROWS + 6, YOKE + 2 * (c - ROWS), YOKE + 12 + yoke(c - ROWS - 6)))
    column = np.where(part == 3, around, 2 * c)
    p, pn = lines(x, n, keys, zip(np.where(last, 21, np.where((part < 3) & (r > 13), 26 + yoke(r - 13), 2 * r)), column, part))
    # The edge at the neck ducks under the collar.
    hid = np.isin(part, [1, 2]) & (r == top) & (np.minimum(c, 28 - c) <= 4)
    p[hid] += 0.005 * unit(([0, 0, p[hid, 2].mean()] - p[hid]) * [1, 0, 1]) - [0, 0.004, 0]
    edge = np.flatnonzero(last)
    p2, n2 = lines(x, n, keys, [(22, v, 3) for v in column[edge]])
    count, m_ = len(p), len(edge)
    band_ = np.array([[edge[i], edge[(i + 1) % m_], count + (i + 1) % m_, count + i] for i in range(m_)])
    p, pn = np.concatenate([p, p2]), np.concatenate([pn, n2])
    p, pn, inside = lining(p, pn, list(range(count, count + m_)), lines(x, n, keys, [(18, v, 3) for v in column[edge]])[0])

    def sleeve_(s):
        # The top of the shoulder goes over into the arm on a longer way than the skin below.
        wide = ease((0.17 - np.linalg.norm(p - joints["shoulder"], axis=1)) / 0.08)[:, None]
        s += (smooth(s, np.concatenate([q, band_, inside[:, ::-1]]), 14) - s) * wide
        # The sleeve ends above the elbow and knows nothing of it.
        s[:, 3] += s[:, 4]
        s[:, 4] = 0
    give = np.zeros(len(p))
    # Only at the belt, on the middle and around the collar the cloth stays where it is.
    away_ = [np.linalg.norm(p[:len(r)] - joints["shoulder"], axis=1), cKDTree(x[throat]).query(p[:len(r)])[0]]
    give[:len(r)] = np.where(part < 3, (0.5 + 0.4 * ease((0.2 - away_[0]) / 0.08)) * ease((r - 1) / 5) * ease((np.abs(p[:len(r), 0]) - 0.03) / 0.05) * ease((away_[1] - 0.025) / 0.05), 0.9 * ease((11 - r) / 8))
    s = cloth(p, pn, np.concatenate([q, band_, inside[:, ::-1]]), np.array(["shirt"] * len(q) + ["trim"] * m_ + ["shirt"] * 2 * m_), 6, give, sleeve_)
    # The strip with the buttons moves with the cloth below it.
    front_ = [[np.flatnonzero((r == k) & (c == col) & (part < 2))[0] for k in range(r[part == 1].max(), -1, -1)] for col in (0, 1)]
    a, b = (p[i] for i in front_)
    f = (0.0155 / b[:, 0])[:, None]
    line, lift, own = a + (b - a) * f, unit(pn[front_[0]] * (1 - f) + pn[front_[1]] * f), s[front_[0]] * (1 - f) + s[front_[1]] * f
    g, gn, gq = sheets(np.stack([a + lift * [0, 0.0022, 0.0022], line + lift * 0.0022], 1), np.stack([line + lift * 0.0022, line + [0.0035, 0, 0] - lift * 0.002], 1))
    # The edges of thin things that lie on the cloth are lines finer than a pixel, so they are not darkened.
    add(g, gn, triangles(gq), "shirt", rig(g, np.concatenate([np.stack([s[front_[0]], own], 1).reshape(-1, len(PARTS)), np.repeat(own, 2, 0)]), joints)).least = 0.8
    w = np.linspace(np.pi / 2, -np.pi / 2, 5)
    way_ = np.r_[0, np.cumsum(np.linalg.norm(np.diff(a, axis=0), axis=1))]
    for spot in np.linspace(0.12, 0.9, 6):
        middle, n_, own = (np.array([np.interp(spot * way_[-1], way_, v) for v in what.T]) for what in (a, pn[front_[0]], s[front_[0]]))
        n_ = unit(n_ * [0, 1, 1])
        high = np.array([0, n_[2], -n_[1]])
        rim = np.outer(np.cos(w), [1, 0, 0]) + np.outer(np.sin(w), high)
        g = middle + n_ * 0.0042 + np.concatenate([[0 * n_], 0.0058 * rim - 0.0012 * n_])
        gn = unit(n_ + np.concatenate([[0 * n_], 0.7 * rim]))
        add(g, gn, np.array([[0, 1 + i + 1, 1 + i] for i in range(4)]), "belt", rig(g, np.tile(own, (len(g), 1)), joints))
    # Collar.
    line = x[np.concatenate([v[np.argsort(keys[1][v])] for v in (np.flatnonzero(throat & (keys[2] == side_)) for side_ in (1, 2))])]
    line = along(line, np.linspace(0, 1, 15))
    core = np.array([0, 0, line[:, 2].mean() + 0.004])
    inward = unit((core - line) * [1, 0, 1])
    spots = dense(fq)
    ground_, up_ = x[spots].mean(1), unit(n[spots].mean(1))

    def laid(out, down, high):
        """A line on the cloth beside the neckline, that high above it."""
        q = line - inward * out - [0, down, 0]
        far, near_ = cKDTree(ground_).query(q, 8)
        w = (1 / (far + 2e-3) ** 2)[..., None]
        below, facing_ = (w * ground_[near_]).sum(1) / w.sum(1), unit((w * up_[near_]).sum(1))
        q += facing_ * (high - np.einsum("ij,ij->i", q - below, facing_))[:, None]
        q[1:-1] = (q[:-2] + 2 * q[1:-1] + q[2:]) / 4
        q[[0, -1], 0] = 0
        return q
    # A flat band that lies on the cloth. Its last row is under the skin of the neck, so nobody looks into the jersey.
    top_ = line + [0, 0.0045, 0]
    g, gn, gq = sheets(np.stack([laid(0.0150, 0.0125, 0.0005), laid(0.0142, 0.0118, 0.0036), laid(0.0055, 0.0045, 0.0050), top_]), np.stack([top_, line + inward * 0.0040 + [0, 0.0010, 0], line + inward * 0.027 - [0, 0.027, 0]]))
    if gn[len(line) // 4] @ inward[len(line) // 4] > 0:
        gn, gq = -gn, gq[:, ::-1]
    # Its edge is finer than a pixel. Lit as steep as it is, it would be a dashed dark line.
    outer = gn[:4 * len(line)].reshape(4, -1, 3)
    outer[:2] = unit(outer[:2] + [[[1.5]], [[0.7]]] * outer[2])

    def worn(own):
        # It moves with the cloth it is sewn to.
        far, near_ = cKDTree(p[:len(r)]).query(g, 4)
        w = 1 / (far + 2e-3)
        own[:] = np.einsum("vk,vkp->vp", w / w.sum(1, keepdims=True), s[near_])
    cloth(g, gn, gq, np.array(["shirt"] * len(gq)), 1, 0.0, worn)
    collar = pieces[-1]
    collar.least = 0.65

    # Head and helmet.
    p, f, n, s = head(at, quads, parts, rest["eye"])
    shell, hole = helmet(p)
    hidden = (p[f][:, :, 1] > HEAD + 0.062).all(1) | ((p[f][:, :, 2] < 0.035) & (p[f][:, :, 1] > HEAD - 0.018)).all(1) | ((p[f][:, :, 2] < 0.04) & (p[f][:, :, 2] > -0.03) & (p[f][:, :, 1] > HEAD - 0.045)).all(1)
    # Under the collar the neck ends.
    core = np.array([0, 0, line[:, 2].mean()])
    away, angle = np.hypot(p[:, 0], p[:, 2] - core[2]), np.arctan2(p[:, 0], p[:, 2] - core[2])
    hole_ = np.interp(angle, np.arctan2(line[:, 0], line[:, 2] - core[2]), np.hypot(line[:, 0], line[:, 2] - core[2])) - 0.007
    # Below the chin the skin goes straight down inside the collar.
    low = ease((HEAD - 0.085 - p[:, 1]) / 0.012) * (away > hole_) * ((p[:, 2] < 0.03) | (p[:, 1] < HEAD - 0.12))
    p[:, [0, 2]] -= (low * (1 - hole_ / np.maximum(1e-9, away)))[:, None] * (p[:, [0, 2]] - core[[0, 2]])
    keep = (p[:, 1] > HEAD - SKULL - 0.075)[f].all(1) & ((away < 0.13) | (p[:, 1] > HEAD - 0.1))[f].all(1)
    panels, rim = cap()
    deep = p[:, 1] > rim(np.arctan2(p[:, 0], p[:, 2] - 0.005)) + 0.008
    for chosen, goal, when in ((keep & ~hidden, 512, ALL), (keep & hidden & ~deep[f].all(1), EAR, FIELDER)):
        names, g = np.unique(f[chosen], return_inverse=True)
        q = p[names]
        # Eyes and lips say the most, then the rest of the face.
        fine = [np.linalg.norm((q - spot) / size, axis=1) for spot, size in ((rest["eye"], [0.02, 0.016, 0.04]), ([0, HEAD - 0.063, 0.1], [0.033, 0.014, 0.04]))]
        care = 1 + 2 * ease((q[:, 2] - 0.05) / 0.03) * ease((q[:, 1] - HEAD + 0.1) / 0.02) + 6 * ease(3 * (1.2 - np.min(fine, 0)))
        a, g = simplify(q, g.reshape(-1, 3), goal, care=care)
        own = rig(a, s[names][cKDTree(q).query(a)[1]], joints)
        # At the collar the skin moves with it.
        same = ease(1 - neck(a) / 0.4)[:, None]
        add(a, carried(a, q, n[names]), g, "skin", own + (collar.bones[cKDTree(collar.at).query(a)[1]] - own) * same, when, (0.5 * ease((neck(a) - 0.2) / 0.4) * ease((1.05 - neck(a)) / 0.3)) * (when == ALL))
    a, an, aq = shell
    add(a, an, triangles(aq), "helmet", bones_of(len(a), head=1.0), BATTER)
    add(hole[0], hole[1], hole[2], "sole", bones_of(len(hole[0]), head=1.0), BATTER)

    for a, an, faces in panels:
        add(a, an, faces, "cap", bones_of(len(a), head=1.0), FIELDER)

    # Sleeve, glove with its cuff.
    a, an, aq, s = forearm(points, share, rest, joints, mats)
    ahead = DOWN["fore"]
    square = unit(ahead * (ELBOW @ ahead) - ELBOW)
    up, front_ = np.cos(LEAN) * square + np.sin(LEAN) * ahead, np.cos(LEAN) * ahead - np.sin(LEAN) * square
    grip = np.stack([np.cross(up, front_), up, front_])
    held = joints["wrist"] + ahead * PALM
    local = lambda v: (v - held) @ grip.T * 100 @ np.array([[1, 0, 0], [0, np.cos(LEAN), np.sin(LEAN)], [0, -np.sin(LEAN), np.cos(LEAN)]])
    arm = local(a).reshape(-1, FOREARM, 3)
    # Its end stays inside the wrist, however far that bends.
    end = a[-FOREARM:]
    end += 0.8 * (end.mean(0) - end)
    add(a, an, triangles(aq), "sleeve", rig(a, s, joints))
    for a, an, faces, own in glove(arm):
        add(held + a @ grip, an @ grip, faces, "glove", own, BATTER)

    # Shoe and sock.
    m = mats[foot]
    for a, an, aq, stuff in (sole, (*upper, ["shoe"] * len(upper[2])), (*laces, ["shirt"] * len(laces[2]))):
        add((a + ground) @ m[:, :3].T + m[:, 3], an @ m[:, :3].T, triangles(aq), np.concatenate([stuff, stuff]), rolled(a[:, 2]))
    shin = unit(joints["knee"] - joints["ankle"])
    side = unit(np.cross(m[:, 2], shin))
    ahead_ = np.cross(shin, side)
    w = np.arange(12) / 12 * 2 * np.pi
    sock = np.stack([joints["ankle"] + shin * h + side[None] * (0.036 * k * np.cos(w))[:, None] + ahead_[None] * (0.045 * k * np.sin(w) - 0.008)[:, None] for h, k in ((0.08, 0.74), (0.035, 0.88), (-0.012, 0.76))])
    a, an, aq = sheets(sock, ring=True)
    if (an[:12] * (sock[0] - sock[0].mean(0))).sum() < 0:
        an, aq = -an, aq[:, ::-1]
    e = np.repeat([0, 0.4, 1], 12)
    add(a, an, triangles(aq), "sleeve", bones_of(len(a), shin2=1 - e, foot=e))

    # In the field the hand goes on straight from the arm. What a glove leaves to be seen of the bare one, its wrist and its back, both sides have.
    axes = np.stack([np.cross(square, ahead), square, ahead])
    place, bend = lambda p: held + p @ axes * 0.01, lambda p: bones_of(len(p), **dict(zip(("fore4", "wrist1", "wrist2", "palm", "hand"), hats(p[:, 2], [-8.2, -7.4, -6.4, -5.4, -1]).T)))
    p, n, faces, loose = bare_hand()
    spots = (p[faces][:, None] * np.array([(i, k, 6 - i - k) for i in range(7) for k in range(7 - i)])[None, :, :, None] / 6).sum(2).reshape(-1, 3)
    rows = np.array([around_wrist(arm, spots, *row) for row in SLEEVE_END])
    # Below the hem it is thinner than the sleeve.
    for q in (p, loose):
        q[:, :2] -= (0.25 * ease((-8.25 - q[:, 2]) / 0.6))[:, None] * (q[:, :2] - rows[1, :, :2].mean(0))
    a, an, aq = tube(rows[:3], rows[2:])
    add(place(a), an @ axes, triangles(aq), "sleeve", bend(a), FIELDER)
    parts, start = [], 0
    for a, an, aq, stuff in fielding_glove():
        parts.append((a, an, aq + start, np.repeat(stuff, len(aq))))
        start += len(a)
    a, an, aq, stuff = (np.concatenate(v) for v in zip(*parts))
    # As large as a real one, some 29 cm from the heel to the tips.
    a = [0, 0, -8] + 0.87 * (a - [0, 0, -8])
    add(place(a), an @ axes, aq, stuff, bones_of(len(a), hand=1.0), FIRST)
    seen = (p[faces, 2] < -5.4).any(1) | (p[faces, 2] < 0).all(1) & (n[faces, 0].sum(1) > 0.6)
    add(place(p), n @ axes, faces, "skin", bend(p), np.where(seen, FIELDER, SECOND), 0.0, place(loose))

    # How much sky each corner sees past what is close to it and moves with it.
    ways = sphere(160)
    for kinds, near_ in (((ALL, BATTER), (ALL, BATTER)), ((FIELDER,), (ALL, FIELDER)), ((FIRST,), (ALL, FIELDER, FIRST)), ((SECOND,), (ALL, FIELDER, SECOND))):
        whole, faces, start = [], [], 0
        for piece in pieces:
            if piece.when.max() in near_:
                whole.append(piece.at)
                faces.append(piece.faces + start)
                start += len(piece.at)
        whole, faces = np.concatenate(whole), np.concatenate(faces)
        # The hands of the two sides are apart in the field.
        whole, faces = doubled(whole, faces) if kinds[0] < FIRST else (whole, faces)
        mine = [piece for piece in pieces if piece.when.max() in kinds]
        normals = np.concatenate([piece.normal for piece in mine])
        free = sight(np.concatenate([piece.at for piece in mine]), normals, whole, faces, ways, 0.004, 0.005, 0.16)
        turned = np.maximum(0, normals @ ways.T)
        light = 0.3 + 0.7 * (free * turned).sum(1) / turned.sum(1)
        for piece, part in zip(mine, np.split(light, np.cumsum([len(piece.at) for piece in mine])[:-1])):
            piece.light = part
    # Where the ears go over into the skin that a helmet leaves free they are lit alike.
    face, ears = (next(piece for piece in pieces if STUFFS[piece.stuff[0]] == "skin" and piece.when.max() == when) for when in (ALL, FIELDER))
    far, near_ = cKDTree(face.at).query(ears.at)
    ears.light += (face.light[near_] - ears.light) * np.exp(-far / 0.01)
    # Creases of skin and leather are too fine for that.
    for piece in pieces:
        part = piece.light
        if STUFFS[piece.stuff[0]] in ("skin", "leather"):
            fine = sight(piece.at, piece.normal, *(doubled(piece.at, piece.faces) if piece.whole else (piece.at, piece.faces)), ways, 0.0015, 0.0012, 0.03)
            turned = np.maximum(0, piece.normal @ ways.T)
            part = part * np.clip(0.3 + (fine * turned).sum(1) / turned.sum(1), 0.7, 1)
            # Eyes and lips are darker than the skin around them.
            for dark, spot, size in ((0.4, rest["eye"] - [0, 0.0054, 0], [0.0115, 0.0036, 0.03]), (0.25, [0, LIPS - 0.001, 0.1], [0.025, 0.0065, 0.04])):
                part = part * (1 - dark * np.exp(-(((piece.at - spot) / size) ** 2).sum(1) ** 2))
        piece.open = smooth(part, piece.faces, 1) * (1 - 0.35 * np.clip(piece.deep / 0.005, -0.3, 1))
        piece.open = np.maximum(piece.open, piece.least)
    local = {"heel": [0, 0.5 * S, -4 * S], "ball": [0, 0.5 * S, 6.7 * S], "toe": [0, 0.5 * S, 11.2 * S]}
    joints = {k: v for k, v in joints.items()} | {k: m[:, :3] @ (np.array(v) + ground) + m[:, 3] for k, v in local.items()} | {"hand": held}
    return pieces, joints, {"up": up, "front": front_}


if __name__ == "__main__":
    write(*build())
