import { PluginContext } from "molstar/lib/mol-plugin/context";
import { DefaultPluginSpec } from "molstar/lib/mol-plugin/spec";
import { Asset } from "molstar/lib/mol-util/assets";
import { UUID } from "molstar/lib/mol-util";
import { v4 as uuidv4 } from "uuid";

export type Atom = {
  x: number;
  y: number;
  z: number;
  element: string;
};

let plugin: PluginContext | null = null;

async function getPlugin() {
  if (!plugin) {
    plugin = new PluginContext(DefaultPluginSpec());
    await plugin.init();
  }
  return plugin;
}

function getTrajectoryFormat(ext?: string) {
  switch (ext) {
    case "pdb":
      return "pdb";
    case "cif":
    case "mmcif":
      return "mmcif";
    case "gro":
      return "gro";
    case "xyz":
      return "xyz";
    case "mol":
      return "mol";
    case "sdf":
      return "sdf";
    case "mol2":
      return "mol2";
    default:
      throw new Error(`Unsupported format: ${ext}`);
  }
}

function isBinaryFormat(ext?: string) {
  switch (ext) {
    case "dcd":
    case "xtc":
    case "trr":
    case "nc":
    case "nctraj":
      return true;
    default:
      return false;
  }
}

export async function parseWithMolstar(file: File): Promise<Atom[]> {
  const plugin = await getPlugin();

  const assetFile: Asset.File = {
    kind: "file",
    id: uuidv4() as UUID,
    name: file.name,
    file: file,
  };
  
  //detect format from extension
  const ext = file.name.split(".").pop()?.toLowerCase();

  const data = await plugin.builders.data.readFile({
    file: assetFile,
    label: file.name,
    isBinary: isBinaryFormat(ext),
  });

  const format = getTrajectoryFormat(ext);
  const trajectory = await plugin.builders.structure.parseTrajectory(
    data.data.ref,
    format,
  );
  const model = await plugin.builders.structure.createModel(trajectory);
  const structure = await plugin.builders.structure.createStructure(model);

  const m = structure.obj!.data.model;
  const hierarchy = m.atomicHierarchy;
  const conf = m.atomicConformation;

  const atoms: Atom[] = [];

  for (let i = 0; i < hierarchy.atoms._rowCount; i++) {
    atoms.push({
      x: conf.x[i],
      y: conf.y[i],
      z: conf.z[i],
      element: hierarchy.atoms.type_symbol.value(i),
    });
  }

  return atoms;
}
