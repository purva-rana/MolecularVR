export const ELEMENT_COLORS: Record<string, number> = {
  H: 0xffffff, // white
  // C: 0xaaaaaa, // gray #aaaaaa
  C: 0x1a977a, // teal  #39a28a #009B77
  N: 0x3050f8, // blue #c990db
  O: 0xdf4545, // red #df4545 #ff0d0d
  S: 0xffff30, // yellow #ffff30 #ffc832
  P: 0xff8000, // orange #ff8000 #ff6600
  FE: 0xe06633, // iron #e06633 #ff9933
  MG: 0x8aff00, // magnesium #8aff00 #99ff33

  // fallback
  DEFAULT: 0xff00ff
}

export const ELEMENT_RADII: Record<string, number> = {
  H: 0.25,
  C: 0.7,
  N: 0.65,
  O: 0.6,
  S: 1.0,
  P: 1.0,

  DEFAULT: 0.7
}