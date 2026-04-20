import MDAnalysis as mda
import numpy as np
import json

# Load your files
u = mda.Universe("abeta_10ns.gro", "abeta_10ns.xtc")

frames = []

for i, ts in enumerate(u.trajectory):
    coords = ts.positions.astype(np.float32).flatten()  # (N,3) → flat

    frames.append({
        "frameIndex": i,
        "coordinates": coords.tolist()  # JSON safe
    })

print("Atom count:", u.atoms.n_atoms)
print("Frame count:", len(frames))

# Save to file
with open("trajectory.json", "w") as f:
    json.dump({
        "atomCount": u.atoms.n_atoms,
        "frames": frames
    }, f)