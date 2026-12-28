/** What the modules hand to each other. Nothing in here, in core/, media/, view/ or ui/ knows which sport it is. */

export type Ctx = CanvasRenderingContext2D

/** A landmark in picture pixels: x to the right, y down. v is how surely it was seen, 0 to 1. */
export interface Pt { x: number; y: number; v: number }

/** The same landmark in metres around the middle of the hips: x to the right, y down, z away from the camera. */
export interface Pt3 { x: number; y: number; z: number }

/** One video frame as the pose model left it: 33 MediaPipe landmarks, or null when nobody was found. */
export interface RawFrame { t: number; p: Pt[] | null; w: Pt3[] | null }
export interface RawTrack { width: number; height: number; frames: RawFrame[] }

/** The long thing in both hands, from the hands to its far end, in picture pixels. Not sure means that it can hardly be seen there and this is an estimate. */
export interface Held { from: { x: number; y: number }; tip: { x: number; y: number }; sure: boolean }

/** The same after core/signal.ts: no gaps, jitter smoothed, left and right never swapped. held is missing where nothing was found in the hands. */
export interface Frame { t: number; p: Pt[]; w: Pt3[]; held?: Held }

/** Frames in time order. t is in seconds of real movement: slow motion is already divided out. */
export interface Track { width: number; height: number; frames: Frame[] }

/** Which way the athlete stands. A right-handed batter seen from the chest side is { lead: 'left', dir: 1 }. */
export interface Facing {
  /** The leg nearer the target. */
  lead: 'left' | 'right'
  /** 1 when the target is on the right of the picture, -1 on the left. */
  dir: 1 | -1
}

/** Frame index of every phase, by phase id. Never decreasing in phase order. */
export type Phases = Record<string, number>

/** Everything known about one movement, worked out from its track alone. The same for a track and its mirror image, except `facing` and `body.origin`. */
export interface Analysis {
  facing: Facing
  phases: Phases
  /** The anchor frame as detected, also when a person moved the anchor by hand. */
  auto: number
  /** Usual time between two frames: no moment is known better than that. */
  step: number
  body: {
    /** Standing height in pixels. */
    scale: number
    /** For every frame, the point on the ground between the feet. Constant for a steady camera, follows the ground when the camera pans. */
    origin: { x: number; y: number }[]
  }
  /** Raw measurements by key, in the units shown to people. */
  values: Record<string, number>
  /** Keys of the values this footage does not show. They are neither compared nor given to people. */
  unseen?: string[]
  /** Speed of the traced point for the timeline, one number per frame, 0 to 1. */
  curve: number[]
  /** What the person should know about this footage, in Japanese. Empty when all is well. */
  notes: string[]
}

export interface Reading { label: string; unit: string; digits: number; ideal: number; self: number }

export interface Metric {
  id: string
  label: string
  /** The number that shows the difference best. */
  main: Reading
  /** The other numbers behind this metric. */
  parts: Reading[]
  /** Both ends of the scale the main numbers are drawn on. */
  range: [number, number]
  /** 0 = the same as the ideal, 1 = clearly different. */
  gap: number
  /** 0 to 100, from the gap. */
  score: number
  /** What is wrong with the main number: key into the advice texts. Says nothing while the gap is 0. */
  cause: string
  /** The phase where the main number shows best. */
  phase: string
  /** True when it leans on depth, which one camera can only estimate. */
  depth: boolean
}

export interface Advice {
  metric: string
  phase: string
  title: string
  /** What differs, with the numbers. */
  gap: string
  /** What that does to the ball. */
  why: string
  /** What to think of next time. */
  cue: string
  drill: { name: string; how: string }
}

export interface Clip {
  name: string
  track: Track
  /** Its figure is a solid body that can be laid over a video as it is. */
  solid?: boolean
  /** Paint frame i over 0,0 – width,height of the track. `only` leaves out the background or the figure where that is possible. While that picture is being decoded the nearest one is shown; onload follows. */
  draw(ctx: Ctx, i: number, only?: 'figure' | 'room'): void
  /** Resolves once frame i can be painted. */
  load(i: number): Promise<void>
  onload: (() => void) | null
  close(): void
}

export interface Demo {
  id: string
  label: string
  /** asRead: the movement as the pose model would read it from a video, which is what an athlete's own video has to be compared with. */
  ideal(asRead?: boolean): Clip
  self(): Clip
}

/** What both hands hold, and how it moves. */
export interface Tool {
  /** What the path of its far end is called. */
  label: string
  /** How long it looks at most from the hands to its far end, in standing heights. */
  length: number
  /** How far above the lower foot its far end stays for a camera at the height of the body, in standing heights. */
  above: number
  /** Seconds from the anchor and the degrees it has usually turned by then: 0 is upright, 90 points away from the target, 180 down, 270 at the target. */
  turn: [number, number][]
}

/** A second joint whose path is worth seeing, and lines that show how it should stand. */
export interface Joint {
  /** What its path is called. */
  label: string
  at(frame: Frame, facing: Facing): { x: number; y: number; v?: number }
  level: { label: string; lines(frame: Frame, facing: Facing): { x: number; y: number }[][] }
}

/** A sport is a folder under sports/ that exports one of these. */
export interface Sport {
  /** Its name in the address and in the database. */
  id: string
  label: string
  /** How to film it, in a line that is read before a video is chosen. */
  filming: string
  phases: { id: string; label: string }[]
  /** The phase that sits at 0.00 s. */
  anchor: string
  /** The phase the paths end with, where the analysis knows one more than the buttons. */
  end?: { id: string; label: string }
  /** The shared timeline, seconds around the anchor. */
  window: [number, number]
  /** How many times slower than life the footage plays: 1, 2, 4, 8 or 16. A person can set what lies between and beyond. */
  guessSlow(track: Track): number
  /** Puts what the pose model could not see in the pictures where it must have been. It keeps a low v and is drawn as an estimate. */
  mend?(track: Track): Track
  /** Pass a frame to move the anchor by hand, and the other phases follow. The first, the last and any outside of the clip throw a RangeError. */
  analyze(track: Track, anchor?: number): Analysis
  compare(ideal: Analysis, self: Analysis): Metric[]
  /** At most three, most important first. Metrics close to the ideal give none. */
  advise(metrics: Metric[]): Advice[]
  /** The point whose path is traced, for batting the grip. Where it is on one side of the body, only the facing tells which. */
  trace(frame: Frame, facing?: Facing): { x: number; y: number; v?: number }
  traceLabel: string
  /** Marks the anchor on that path with the name of its phase. */
  marked?: true
  joint?: Joint
  /** Missing where the hands do not hold one thing together. */
  tool?: Tool
  /** How far the movement reaches behind the ground point, before it and above it, in standing heights. */
  room?: { behind: number; ahead: number; above: number }
  demos: Demo[]
}

/** One half of the comparison, ready to draw: already mirrored when flip is on. */
export interface Side {
  role: 'ideal' | 'self'
  /** What people call this side: the athlete's name, where one was given. */
  name: string
  clip: Clip
  flip: boolean
  track: Track
  analysis: Analysis
}
