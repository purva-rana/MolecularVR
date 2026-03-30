export const ELEMENT_COLORS: Record<string, number> = {
  H: 0xe0e0e0, // white #e0e0e0
  // C: 0xaaaaaa, // gray #aaaaaa
  C: 0x29b090, // teal  #39a28a #009B77 #29b090 #1a977a
  N: 0x3366ff, // blue #edb4ff #6F85E7 #3050f8 #3366ff
  O: 0xdf4545, // red #df4545 #ff0d0d #E7706F
  S: 0xffcc00, // yellow #ffff30 #ffc832 #ffcc00
  P: 0xff8800, // orange #ff8800 #ff6600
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
  C: 0x909090, // grey #909090 #cc39a28a #39a28a 
  N: 0x3050f8, // blue
  O: 0xd42e2e, // red #ff0d0d #d42e2e ff6347
  S: 0xffff30, // yellow
  P: 0xff8000, // orange

  // common extras
  FE: 0xe06633, // iron #e06633 #ff9933
  MG: 0x8aff00, // magnesium #8aff00 #99ff33
  CL: 0x1ff01f, // chlorine #1ff01f #33ff33
  NA: 0xab5cf2, // sodium #ab5cf2 #cccccc
  K: 0x8f40d4, // potassium #8f40d4 #3b1111
  CA: 0x3dff00, // calcium #3dff00 #99ff33

  DEFAULT: 0xff00ff // magenta for unknown elements
};