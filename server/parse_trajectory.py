#!/usr/bin/env python3 
"""
parse_trajectory.py <topology_path> <trajectory_path>

Parses a molecular dynamics trajectory using MDAnalysis and outputs JSON to stdout.
MDAnalysis auto-detects formats, so XTC, TRR, DCD, NC, GRO (multi-frame), etc. all work.
Now also runs DSSP on frame 0 to assign secondary structure per residue.

Output JSON schema:
{
  "atomCount": int,
  "frames": [[x0,y0,z0,...], ...],
  "secondaryStructure": ["H","E","C",...] | null,  // per residue, DSSP on frame 0
  "caIndices": [int, ...]                           // atom indices of CA atoms
}
"""

import sys
import json
import warnings
import numpy as np

warnings.filterwarnings("ignore") #supress warnings to stderr or silence

# Redirect any stray stdout from imports to stderr before the json.dump
_real_stdout = sys.stdout
sys.stdout = sys.stderr  # redirect during imports / universe loading

def get_secondary_structure(universe):
    """
    Run DSSP on frame 0. Returns (ss_list, ca_indices) or (None, []) on failure.
    ss_list entries: 'H' helix, 'E' sheet, 'C' coil/other.
    """
    try:
        from MDAnalysis.analysis.dssp import DSSP
    except ImportError:
        print("[parse_trajectory] MDAnalysis.analysis.dssp not available — skipping SS", file=sys.stderr)
        return None, []

    try:
        protein = universe.select_atoms("protein")
        if len(protein) == 0:
            print("[parse_trajectory] No protein atoms — skipping SS", file=sys.stderr)
            return None, []

        universe.trajectory[0]
        dssp = DSSP(universe).run(start=0, stop=1)
        raw_ss = list(dssp.results.dssp[0])

        ca_atoms = protein.select_atoms("name CA")
        ca_indices = ca_atoms.indices.tolist()

        # Normalize extended DSSP codes to H/E/C
        normalized = []
        for s in raw_ss:
            if s in ('H', 'G', 'I'):
                normalized.append('H')
            elif s in ('E', 'B'):
                normalized.append('E')
            else:
                normalized.append('C')

        print(f"[parse_trajectory] DSSP secondary structure: {normalized}", file=sys.stderr)
        return normalized, ca_indices

    except Exception as e:
        print(f"[parse_trajectory] DSSP failed: {e}", file=sys.stderr)
        return None, []
    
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
    secondary_structure, ca_indices = get_secondary_structure(universe)


    frames = []

    for _ts in universe.trajectory:
        # positions shape: (n_atoms, 3), dtype float32
        flat_coords = universe.atoms.positions.astype(
            np.float32).flatten().tolist()
        frames.append(flat_coords)

    output = {
        "atomCount": atom_count,
        "frames": frames,
        "secondaryStructure": secondary_structure,
        "caIndices": ca_indices
    }

    sys.stdout = _real_stdout  # restore before writing JSON
    # Single json.dump to stdout - server reads this
    json.dump(output, sys.stdout)


if __name__ == "__main__":
    main()
