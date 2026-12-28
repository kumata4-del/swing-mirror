import type { Sport } from '../types.ts'
import { batting } from './batting/index.ts'
import { pitching } from './pitching/index.ts'

/** The page starts with the first one, and it is the one of everything kept before there was a second. Another sport needs its folder and a line here. */
export const sports: Sport[] = [batting, pitching]
