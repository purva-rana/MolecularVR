#!/usr/bin/env python3
"""
parse_trajectory.py <topology_path> <trajectory_path>

Parses a molecular dynamics trajectory using MDAnalysis and outputs JSON to stdout.
MDAnalysis auto-detects formats, so XTC, TRR, DCD, NC, GRO (multi-frame), etc. all work.

Output JSON schema:
{
  "atomCount": int,
  "frames": [
    [x0, y0, z0, x1, y1, z1, ...],  // frame 0 - flat float array, Angstroms
    ...
  ]
}
"""

import sys
import json
import numpy as np


def main():
    if len(sys.argv) < 3:
        print("Usage: parse_trajectory.py <topology> <trajectory>", file=sys.stderr)
        sys.exit(1)

    topology_path = sys.argv[1]
    trajectory_path = sys.argv[2]

    try:
        import MDAnalysis as mda
    except ImportError:
        print("MDAnalysis not installed. Run: pip install MDAnalysis", file=sys.stderr)
        sys.exit(1)

    try:
        universe = mda.Universe(topology_path, trajectory_path)
    except Exception as e:
        print(f"Failed to load files: {e}", file=sys.stderr)
        sys.exit(1)

    atom_count = universe.atoms.n_atoms
    frames = []

    for _ts in universe.trajectory:
        # positions shape: (n_atoms, 3), dtype float32
        flat_coords = universe.atoms.positions.astype(
            np.float32).flatten().tolist()
        frames.append(flat_coords)

    output = {
        "atomCount": atom_count,
        "frames": frames,
    }

    # Single json.dump to stdout — server reads this
    json.dump(output, sys.stdout)


if __name__ == "__main__":
    main()
