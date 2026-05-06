#!/usr/bin/env python3
"""
dssp_only.py <topology_path>

Runs DSSP on frame 0 of a topology file and outputs JSON to stdout.
No trajectory iteration — fast.

Output:
{
  "secondaryStructure": ["H","E","C",...] | null,
  "caIndices": [int, ...]
}
"""

import sys
import json
import warnings

warnings.filterwarnings("ignore")

_real_stdout = sys.stdout
sys.stdout = sys.stderr


def main():
    if len(sys.argv) < 2:
        print("Usage: dssp_only.py <topology_path>", file=sys.stderr)
        sys.exit(1)

    topology_path = sys.argv[1]

    try:
        import MDAnalysis as mda
    except ImportError:
        print("MDAnalysis not installed.", file=sys.stderr)
        sys.exit(1)

    try:
        universe = mda.Universe(topology_path)
    except Exception as e:
        print(f"Failed to load topology: {e}", file=sys.stderr)
        sys.exit(1)

    secondary_structure = None
    ca_indices = []

    try:
        from MDAnalysis.analysis.dssp import DSSP

        protein = universe.select_atoms("protein")
        if len(protein) > 0:
            dssp = DSSP(universe).run(start=0, stop=1)
            raw_ss = list(dssp.results.dssp[0])

            ca_atoms = protein.select_atoms("name CA")
            ca_indices = ca_atoms.indices.tolist()

            normalized = []
            for s in raw_ss:
                if s in ('H', 'G', 'I'):
                    normalized.append('H')
                elif s in ('E', 'B'):
                    normalized.append('E')
                else:
                    normalized.append('C')

            secondary_structure = normalized
    except Exception as e:
        print(f"[dssp_only] DSSP failed: {e}", file=sys.stderr)

    sys.stdout = _real_stdout
    json.dump({"secondaryStructure": secondary_structure,
              "caIndices": ca_indices}, sys.stdout)


if __name__ == "__main__":
    main()
