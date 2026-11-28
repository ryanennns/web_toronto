import sys

import bpy

output = sys.argv[sys.argv.index("--") + 1]
scene = bpy.context.scene
scene.frame_set(1)

asset = bpy.data.collections["TTC Toronto Rocket"]
keep = set(asset.all_objects)

armature = next(obj for obj in keep if obj.type == "ARMATURE")
car_bones = sorted(armature.data.bones, key=lambda bone: bone.head_local.x)
car_index = {bone.name: i for i, bone in enumerate(car_bones)}
print("Cars by index:", [bone.name for bone in car_bones])


def stamp(obj):
    mesh = obj.data
    if mesh.users > 1:
        obj.data = mesh = mesh.copy()
    if "_ARTICULATION" in mesh.attributes:
        mesh.attributes.remove(mesh.attributes["_ARTICULATION"])
    values = mesh.attributes.new("_ARTICULATION", "FLOAT_VECTOR", "POINT").data

    if obj.parent_type == "BONE":
        car = car_index[obj.parent_bone]
        for value in values:
            value.vector = (car, car, 0.0)
        return

    groups = {
        group.index: car_index[group.name]
        for group in obj.vertex_groups
        if group.name in car_index
    }
    if len(set(groups.values())) != 2:
        raise RuntimeError(f"{obj.name} is neither on a car bone nor a gangway")
    car_a, car_b = sorted(set(groups.values()))
    for vertex, value in zip(mesh.vertices, values):
        weights = {car_a: 0.0, car_b: 0.0}
        for element in vertex.groups:
            if element.group in groups:
                weights[groups[element.group]] += element.weight
        total = weights[car_a] + weights[car_b]
        value.vector = (car_a, car_b, weights[car_b] / total if total else 0.5)


door_controls = [
    obj for obj in keep if obj.type == "EMPTY" and obj.name.endswith("Door Control")
]
door_panels = [
    obj
    for obj in keep
    if obj.type == "MESH" and obj.users_collection[0].name.endswith("Sliding doors")
]


def set_doors(opening):
    for control in door_controls:
        if control.animation_data:
            control.animation_data.action = None
        control["Opening"] = opening
        control.update_tag()
    for panel in door_panels:
        panel.update_tag()
    scene.frame_set(1)
    depsgraph = bpy.context.evaluated_depsgraph_get()
    return {
        panel.name: panel.evaluated_get(depsgraph).matrix_world.translation.copy()
        for panel in door_panels
    }


closed = set_doors(0.0)
opened = set_doors(1.0)
closed_again = set_doors(0.0)
door_travel = {name: opened[name] - closed[name] for name in closed}
if any((closed_again[name] - closed[name]).length > 1e-6 for name in closed):
    raise RuntimeError("doors did not close again")
for name, travel in door_travel.items():
    if abs(travel.y) > 1e-6 or abs(travel.z) > 1e-6 or abs(travel.x) < 0.1:
        raise RuntimeError(f"{name} does not slide along the train: {travel}")
print(
    f"{len(door_panels)} door panels slide",
    sorted({round(travel.x, 3) for travel in door_travel.values()}),
    "m",
)


def stamp_door(obj):
    mesh = obj.data
    if "_DOOR" in mesh.attributes:
        mesh.attributes.remove(mesh.attributes["_DOOR"])
    values = mesh.attributes.new("_DOOR", "FLOAT_VECTOR", "POINT").data
    travel = door_travel.get(obj.name)
    side = 0.0
    if travel is not None:
        side = 1.0 if " +Y " in obj.name else -1.0 if " -Y " in obj.name else 0.0
        if not side:
            raise RuntimeError(f"{obj.name} is on neither side")
    for value in values:
        value.vector = (travel.x if travel else 0.0, side, 0.0)


meshes = [obj for obj in keep if obj.type == "MESH"]
for obj in meshes:
    stamp(obj)
    stamp_door(obj)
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
