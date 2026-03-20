export const ELEMENT_COLORS: Record<string, number> = {
  H: 0xffffff, // white
  // C: 0xaaaaaa, // gray #aaaaaa
  C: 0x1a977a, // teal  #39a28a #009B77 #1a977a
  N: 0x6F85E7, // blue #edb4ff #6F85E7 #3050f8
  O: 0xE7706F, // red #df4545 #ff0d0d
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

export const CPK_COLORS: Record<string, number> = {
  H: 0xffffff, // white
  C: 0x909090, // grey
  N: 0x3050f8, // blue
  O: 0xd42e2e, // red #ff0d0d #d42e2e
  S: 0xffff30, // yellow
  P: 0xff8000, // orange

  // common extras
  FE: 0xe06633, // iron #e06633 #ff9933
  MG: 0x8aff00, // magnesium #8aff00 #99ff33
  CL: 0x1ff01f, // chlorine #1ff01f #33ff33
  NA: 0xab5cf2, // sodium #ab5cf2 #cccccc
  K: 0x8f40d4, // potassium #8f40d4 #cccccc
  CA: 0x3dff00, // calcium #3dff00 #99ff33

  DEFAULT: 0xff00ff // magenta for unknown elements
};