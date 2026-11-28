import sys

import bpy

# usage: blender -b <vehicle.blend> --python scripts/export-sectioned-vehicle.py --
#            <out.glb> <collection> <bellows from:to>...
#
# For an articulated vehicle modelled without a rig (no armature, no door
# controls), e.g. the TTC streetcar. Sections are the stretches between the
# given bellows, numbered from the lowest x up. Each vertex is stamped with
# the section it's in as _ARTICULATION, like scripts/export-train.py does
# from a rig; a vertex on a bellows blends between the sections either side
# by how far along the bellows it is. Doors are painted on, so _DOOR is zero.
args = sys.argv[sys.argv.index("--") + 1 :]
output, collection, *bellows_args = args
bellows = sorted(tuple(float(v) for v in arg.split(":")) for arg in bellows_args)
for a, b in bellows:
    if not a < b:
        raise RuntimeError(f"bellows {a}:{b} must run from lower to higher x")
for (_, b), (a, _) in zip(bellows, bellows[1:]):
    if not b < a:
        raise RuntimeError("bellows overlap")

scene = bpy.context.scene
scene.frame_set(1)
asset = bpy.data.collections[collection]
keep = set(asset.all_objects)
if any(obj.type == "ARMATURE" for obj in keep):
    raise RuntimeError(f"{collection} has a rig; use scripts/export-train.py")
meshes = [obj for obj in keep if obj.type == "MESH"]


def articulation(x):
    for car, (a, b) in enumerate(bellows):
        if x <= a:
            return (car, car, 0.0)
        if x < b:
            return (car, car + 1, (x - a) / (b - a))
    return (len(bellows), len(bellows), 0.0)


counts = [0] * (len(bellows) + 1)
blended = 0
for obj in meshes:
    mesh = obj.data
    if mesh.users > 1:
        obj.data = mesh = mesh.copy()
    for name in ("_ARTICULATION", "_DOOR"):
        if name in mesh.attributes:
            mesh.attributes.remove(mesh.attributes[name])
    values = mesh.attributes.new("_ARTICULATION", "FLOAT_VECTOR", "POINT").data
    doors = mesh.attributes.new("_DOOR", "FLOAT_VECTOR", "POINT").data
    for vertex, value, door in zip(mesh.vertices, values, doors):
        a, b, t = articulation((obj.matrix_world @ vertex.co).x)
        value.vector = (a, b, t)
        door.vector = (0.0, 0.0, 0.0)
        counts[a if t < 0.5 else b] += 1
        blended += 0 < t < 1
print(f"Sections by index (lowest x first): {counts} vertices, {blended} blended")
if not all(counts):
    raise RuntimeError("a section has no vertices; check the bellows")
print(f"Stamped {len(meshes)} meshes with _ARTICULATION and _DOOR")

bpy.ops.object.select_all(action="DESELECT")
for obj in keep:
    obj.hide_set(False)
    obj.select_set(True)

bpy.ops.export_scene.gltf(
    filepath=output,
    export_format="GLB",
    use_selection=True,
    export_apply=True,
    export_attributes=True,
    export_animations=False,
    export_skins=False,
    export_cameras=False,
    export_lights=False,
    export_yup=True,
)
print(f"Exported {len(keep)} objects to {output}")
