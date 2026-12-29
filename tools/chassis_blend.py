"""Makes site/blend/chassis.blend.gz: the empty scene that site/js/echo/scene.js
fills with a suit, a banner and a tag. It holds nothing from the game.

    blender --background --factory-startup --python tools/chassis_blend.py

The page finds things by the names given here, so change them in both places.
"""
import gzip
import math
import os
import tempfile

import bpy

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '..', 'site', 'blend', 'chassis.blend.gz')

for ob in list(bpy.data.objects):
    bpy.data.objects.remove(ob)
for kind in ('meshes', 'materials', 'lights', 'cameras', 'images', 'brushes', 'palettes', 'linestyles', 'worlds'):
    data = getattr(bpy.data, kind)
    for x in list(data):
        data.remove(x)

scene = bpy.context.scene
scene.name = 'Echo VR chassis'
scene.collection.children[0].name = 'Echo VR'
room = scene.collection.children[0]


class Nodes:
    """Short words for building a node tree."""

    def __init__(self, tree):
        self.tree, self.x = tree, 0
        tree.nodes.clear()

    def add(self, kind, name=None, at=(0, 0), **props):
        n = self.tree.nodes.new(kind)
        n.location = (at[0] * 220, at[1] * 180)
        if name:
            n.name = n.label = name
        for k, v in props.items():
            setattr(n, k, v)
        return n

    def link(self, a, b):
        self.tree.links.new(a, b)

    def put(self, socket, v):
        if isinstance(v, bpy.types.NodeSocket):
            self.link(v, socket)
        else:
            socket.default_value = v

    def math(self, op, a, b=0.0, at=(0, 0), clamp=False):
        n = self.add('ShaderNodeMath', at=at, operation=op, use_clamp=clamp)
        self.put(n.inputs[0], a)
        self.put(n.inputs[1], b)
        return n.outputs[0]

    def vec(self, op, a, b, at=(0, 0)):
        n = self.add('ShaderNodeVectorMath', at=at, operation=op)
        self.put(n.inputs[0], a)
        self.put(n.inputs[1], b)
        return n.outputs['Value' if op == 'DOT_PRODUCT' else 'Vector']

    def mix(self, a, b, t, at=(0, 0), how='MIX'):
        n = self.add('ShaderNodeMix', at=at, data_type='RGBA', blend_type=how)
        self.put(n.inputs[0], t)
        self.put(n.inputs[6], a)
        self.put(n.inputs[7], b)
        return n.outputs[2]

    def value(self, name, v, at=(0, 0)):
        n = self.add('ShaderNodeValue', name, at)
        n.outputs[0].default_value = v
        return n.outputs[0]

    def rgb(self, name, v, at=(0, 0)):
        n = self.add('ShaderNodeRGB', name, at)
        n.outputs[0].default_value = (*v, 1)
        return n.outputs[0]

    def driven(self, name, at=(0, 0)):
        """A number that follows the frame: the page writes the formula."""
        out = self.value(name, 0, at)
        d = out.driver_add('default_value').driver
        d.type = 'SCRIPTED'
        d.expression = 'frame*0'
        return out

    def image(self, name, image, uv=None, at=(0, 0)):
        n = self.add('ShaderNodeTexImage', name, at, image=image)
        if uv is not None:
            self.link(uv, n.inputs[0])
        return n

    def uv(self, name, at=(0, 0)):
        return self.add('ShaderNodeUVMap', at=at, uv_map=name).outputs[0]


folder = tempfile.mkdtemp()


def picture(name, colour):
    path = os.path.join(folder, 'dot.png')
    dot = bpy.data.images.new('dot', 1, 1)
    dot.filepath_raw, dot.file_format = path, 'PNG'
    dot.save()
    bpy.data.images.remove(dot)
    im = bpy.data.images.load(path)
    im.name = name
    im.colorspace_settings.name = 'sRGB' if colour else 'Non-Color'
    im.alpha_mode = 'STRAIGHT'
    im.pack()
    im.filepath = im.filepath_raw = ''
    im.packed_files[0].filepath = ''
    os.remove(path)
    return im


def material(name):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    return m, Nodes(m.node_tree)


# The suit's lamps: one colour, a slow change between two or three, or a picture running along them.
lamps = bpy.data.node_groups.new('Echo lamps', 'ShaderNodeTree')
lamps.interface.new_socket('Scale', in_out='INPUT', socket_type='NodeSocketFloat')
lamps.interface.new_socket('Color', in_out='OUTPUT', socket_type='NodeSocketColor')
n = Nodes(lamps)
scale = n.add('NodeGroupInput', at=(-5, 0)).outputs[0]
xyz = n.add('ShaderNodeSeparateXYZ', at=(-5, 1))
n.link(n.uv('Lights', (-6, 1)), xyz.inputs[0])
down = n.math('MULTIPLY', n.math('SUBTRACT', 1, xyz.outputs[1], (-4, 0)), scale, (-3, 0))
down = n.math('SUBTRACT', 1, n.math('ADD', down, n.driven('Run', (-3, -1)), (-2, 0)), (-1, 0))
at = n.add('ShaderNodeCombineXYZ', at=(0, 0))
n.link(n.math('MULTIPLY', xyz.outputs[0], scale, (-3, 1)), at.inputs[0])
n.link(down, at.inputs[1])
run = n.add('ShaderNodeSeparateColor', at=(2, 0))
n.link(n.image('Run picture', picture('Lights', False), at.outputs[0], (1, 0)).outputs[0], run.inputs[0])
one = n.mix(n.rgb('Colour 1', (1, 1, 1), (2, 3)), n.rgb('Colour 2', (1, 1, 1), (2, 2)),
            n.math('MULTIPLY', run.outputs[0], n.driven('Change 1', (2, -1)), (3, 0)), (4, 1))
two = n.mix(one, n.rgb('Colour 3', (1, 1, 1), (4, 2)), n.driven('Change 2', (4, 0)), (5, 1))
n.link(two, n.add('NodeGroupOutput', at=(6, 1)).inputs[0])


def surface(n, name, at):
    """The painted colour, the packed surface map and the normal map, on a Principled shader."""
    uv = n.uv('UVMap', (-5, 0))
    colour = n.image('Colour', picture(name + ' colour', True), uv, (-4, 2))
    s = n.image('Surface', picture(name + ' surface', False), uv, (-4, 0))
    normal = n.image('Normal', picture(name + ' normal', False), uv, (-4, -2))
    glow = n.image('Glow', picture(name + ' glow', True), uv, (-4, -4))
    parts = n.add('ShaderNodeSeparateColor', at=(-2, 0))
    n.link(s.outputs[0], parts.inputs[0])
    bump = n.add('ShaderNodeNormalMap', at=(-2, -2), uv_map='UVMap')
    n.link(normal.outputs[0], bump.inputs[1])
    shader = n.add('ShaderNodeBsdfPrincipled', at=at)
    shade = n.mix(colour.outputs[0], parts.outputs[0], n.value('Occlusion', 0.75, (-2, 3)), (-1, 2), 'MULTIPLY')
    n.link(shade, shader.inputs['Base Color'])
    n.link(parts.outputs[1], shader.inputs['Roughness'])
    n.link(parts.outputs[2], shader.inputs['Metallic'])
    n.link(bump.outputs[0], shader.inputs['Normal'])
    shader.inputs['Specular IOR Level'].default_value = 0.375  # the game's 3 % reflection
    shader.inputs['Emission Strength'].default_value = 1
    return shader, glow


suit, n = material('Suit')
shader, glow = surface(n, 'Suit', (2, 1))
group = n.add('ShaderNodeGroup', 'Echo lamps', (-1, -4), node_tree=lamps)
n.link(n.value('Lights scale', 1, (-2, -5)), group.inputs[0])
lit = n.mix(glow.outputs[0], group.outputs[0], 1, (0, -3), 'MULTIPLY')
n.link(n.vec('MULTIPLY', lit, n.value('Lights strength', 2, (0, -4)), (1, -3)), shader.inputs['Emission Color'])
n.link(shader.outputs[0], n.add('ShaderNodeOutputMaterial', at=(4, 1)).inputs[0])

visor, n = material('Visor')
shader, glow = surface(n, 'Visor', (3, 1))
own = n.vec('MULTIPLY', n.mix(glow.outputs[0], n.rgb('Glow colour', (1, 1, 1), (-2, -4)), 1, (0, -3), 'MULTIPLY'), n.value('Glow strength', 1, (0, -4)), (1, -3))
# The emote: all its frames on one sheet, and the number of the one to show follows the timeline.
uv = n.uv('Emote', (-6, -7))
xyz = n.add('ShaderNodeSeparateXYZ', at=(-5, -8))
n.link(uv, xyz.inputs[0])
inside = 1.0
for i in (0, 1):
    for op, edge in (('GREATER_THAN', 0.0), ('LESS_THAN', 1.0)):
        inside = n.math('MULTIPLY', inside, n.math(op, xyz.outputs[i], edge, (-4 + i, -9)), (-2 + i, -9))
moved, size = n.add('ShaderNodeCombineXYZ', at=(-4, -6)), n.add('ShaderNodeCombineXYZ', at=(-3, -6))
n.link(n.driven('Emote column', (-5, -5)), moved.inputs[0])
n.link(n.driven('Emote row', (-5, -6)), moved.inputs[1])
n.link(n.value('Emote width', 1, (-4, -5)), size.inputs[0])
n.link(n.value('Emote height', 1, (-4, -5.5)), size.inputs[1])
face = n.image('Emote', picture('Emote', False), n.vec('MULTIPLY', n.vec('ADD', uv, moved.outputs[0], (-3, -7)), size.outputs[0], (-2, -7)), (-1, -7))
on = n.math('MULTIPLY', inside, n.driven('Emote on', (0, -9)), (1, -9))
face = n.vec('MULTIPLY', n.mix(face.outputs[0], n.rgb('Emote colour', (1, 1, 1), (-1, -6)), 1, (0, -7), 'MULTIPLY'),
             n.math('MULTIPLY', on, n.value('Emote strength', 1, (1, -8)), (2, -8)), (2, -6))
n.link(n.vec('ADD', own, face, (2, -3)), shader.inputs['Emission Color'])
# Glass: the light of the glass itself, plus some of what is behind it. Its inside is not drawn.
clear = n.image('Clear', picture('Visor clear', False), n.uv('UVMap', (0, 4)), (1, 4))
through = n.vec('MULTIPLY', clear.outputs[0], n.value('Clear strength', 1, (1, 3)), (3, 3))
hole, both, side = n.add('ShaderNodeBsdfTransparent', at=(4, 3)), n.add('ShaderNodeAddShader', at=(5, 1)), n.add('ShaderNodeMixShader', at=(6, 1))
n.link(through, hole.inputs[0])
n.link(shader.outputs[0], both.inputs[0])
n.link(hole.outputs[0], both.inputs[1])
n.link(n.add('ShaderNodeNewGeometry', at=(5, 3)).outputs['Backfacing'], side.inputs[0])
n.link(both.outputs[0], side.inputs[1])
n.link(n.add('ShaderNodeBsdfTransparent', at=(5, 0)).outputs[0], side.inputs[2])
n.link(side.outputs[0], n.add('ShaderNodeOutputMaterial', at=(7, 1)).inputs[0])
visor.surface_render_method = 'BLENDED'


def sheet(name):
    """A flat picture in its own colours, whatever the light."""
    m, n = material(name)
    im = n.image('Picture', picture(name, True), n.uv('UVMap', (-1, 0)), (0, 0))
    im.extension = 'EXTEND'
    glow, hole, mix = n.add('ShaderNodeEmission', at=(2, 0)), n.add('ShaderNodeBsdfTransparent', at=(2, 1)), n.add('ShaderNodeMixShader', at=(3, 0))
    n.link(im.outputs[0], glow.inputs[0])
    n.link(im.outputs[1], mix.inputs[0])
    n.link(hole.outputs[0], mix.inputs[1])
    n.link(glow.outputs[0], mix.inputs[2])
    n.link(mix.outputs[0], n.add('ShaderNodeOutputMaterial', at=(4, 0)).inputs[0])
    m.surface_render_method = 'BLENDED'
    return m


def mesh(name, corners, m, uvs=('UVMap',)):
    me = bpy.data.meshes.new(name)
    me.from_pydata(corners, [], [tuple(range(len(corners)))])
    for uv in uvs:
        layer = me.uv_layers.new(name=uv)
        for i, at in enumerate(((0, 0), (1, 0), (1, 1), (0, 1))[:len(corners)]):
            layer.uv[i].vector = at
    me.materials.append(m)
    ob = bpy.data.objects.new(name, me)
    room.objects.link(ob)
    return ob


# Blender's axes: the game's (x, y, z) is (x, -z, y) here.
root = bpy.data.objects.new('Chassis', None)
root.empty_display_size = 0.25
room.objects.link(root)
for name, m in (('Suit part', suit), ('Visor part', visor)):
    part = mesh(name, [(0, 0, 0), (1, 0, 0), (0, 0, 1)], m, ('UVMap', 'Lights', 'Emote'))
    part.data.attributes.new('custom_normal', 'FLOAT_VECTOR', 'CORNER')
    part.parent = root

W, H = 2.048, 4.096
banner = mesh('Banner', [(-W / 2, 0, 0), (W / 2, 0, 0), (W / 2, 0, H), (-W / 2, 0, H)], sheet('Banner'))
banner.location = (-0.3912, 0.8912, -0.6293)
banner.rotation_euler = (0, 0, 0.04447)

camera = bpy.data.objects.new('Camera', bpy.data.cameras.new('Camera'))
camera.data.sensor_fit = 'VERTICAL'
camera.data.angle = 0.7
camera.data.clip_start = 0.02
camera.rotation_mode = 'XYZ'
room.objects.link(camera)
scene.camera = camera

# The tag stands on its foot over the head and turns to the camera, as in the game.
tag = mesh('Tag', [(-0.5, 0.25, 0), (0.5, 0.25, 0), (0.5, 0.583, 0), (-0.5, 0.583, 0)], sheet('Tag'))
turn = tag.constraints.new('TRACK_TO')
turn.name = 'Turn to the camera'
turn.target = camera
turn.track_axis, turn.up_axis = 'TRACK_Z', 'UP_Y'


def lamp(name, to, power):
    """A lamp far off in the direction `to`, in the game's axes."""
    light = bpy.data.lights.new(name, 'SUN')
    top = max(power)
    light.color, light.energy, light.angle = [c / top for c in power], top, math.radians(4)
    ob = bpy.data.objects.new(name, light)
    x, y, z = to
    import mathutils
    ob.rotation_euler = mathutils.Vector((x, -z, y)).to_track_quat('Z', 'Y').to_euler()
    ob.location = mathutils.Vector((x, -z, y)).normalized() * 4
    room.objects.link(ob)


lamp('Key light', (0.45, 0.75, 0.6), (2.6, 2.55, 2.45))
lamp('Rim light', (-0.8, 0.35, -0.55), (0.9, 1.1, 1.4))

# The room the page's preview is lit by: floor, walls, a ceiling light and two strips.
world = bpy.data.worlds.new('Studio')
world.use_nodes = True
scene.world = world
n = Nodes(world.node_tree)
d = n.add('ShaderNodeTexCoord', at=(-6, 0)).outputs['Generated']


def ramp(v, a, b, y):
    r = n.add('ShaderNodeMapRange', at=(-2, y), interpolation_type='SMOOTHSTEP')
    n.link(v, r.inputs[0])
    r.inputs[1].default_value, r.inputs[2].default_value = a, b
    return r.outputs[0]


def toward(x, y, z, row):
    k = math.sqrt(x * x + y * y + z * z)
    return n.vec('DOT_PRODUCT', d, (x / k, -z / k, y / k), (-4, row))


up = toward(0, 1, 0, 0)
light = n.mix((0.05, 0.055, 0.065, 1), (0.34, 0.37, 0.42, 1), ramp(up, -0.74, 0.84, 2), (0, 2))
for v, a, b, c, y in ((up, 0.68, 0.814, (1.5, 1.52, 1.58), 1), (toward(-0.9, 0.25, 0.45, -1), 0.82, 0.93, (1.3, 1.25, 1.2), 0), (toward(0.95, 0.15, -0.1, -2), 0.84, 0.95, (0.9, 1.05, 1.3), -1)):
    light = n.mix(light, (*c, 1), ramp(v, a, b, y), (2 - y, y), 'ADD')
show = n.mix(light, (0.055, 0.062, 0.075, 1), n.add('ShaderNodeLightPath', at=(3, 3)).outputs['Is Camera Ray'], (4, 1))
back = n.add('ShaderNodeBackground', at=(5, 1))
n.link(show, back.inputs[0])
n.link(back.outputs[0], n.add('ShaderNodeOutputWorld', at=(6, 1)).inputs[0])

r = scene.render
r.engine = 'BLENDER_EEVEE'
r.resolution_x, r.resolution_y, r.resolution_percentage = 2160, 2160, 100
r.fps = 30
r.filepath = '//chassis'
r.image_settings.file_format = 'PNG'
scene.view_settings.view_transform = 'Standard'  # keeps the tint, banner and tag in their own colours
scene.cycles.samples = 256
scene.eevee.taa_render_samples = 128
scene.eevee.use_raytracing = True

layout = bpy.data.workspaces.get('Layout')
if layout:
    bpy.context.window.workspace = layout
for w in list(bpy.data.workspaces):
    if w != layout:
        bpy.data.batch_remove([w])
for screen in bpy.data.screens:
    for area in screen.areas:
        if area.type == 'VIEW_3D':
            space = area.spaces.active
            space.shading.type = 'RENDERED'
            space.overlay.show_floor = space.overlay.show_axis_x = space.overlay.show_axis_y = False
            space.region_3d.view_perspective = 'CAMERA'

bpy.ops.outliner.orphans_purge(do_recursive=True)
path = os.path.join(folder, 'chassis.blend')
bpy.ops.wm.save_as_mainfile(filepath=path, compress=False, relative_remap=False)
with open(path, 'rb') as f:
    data = f.read()
os.remove(path)
os.rmdir(folder)
# The file remembers where it was saved: that is nobody's business.
for kept in (path, os.path.join(folder, 'dot.png'), folder):
    for way in {kept, kept.replace('\\', '/')}:
        for hide in (way.encode(), way.encode()[1:]):  # a cleared path has lost only its first letter
            data = data.replace(hide, b'\0' * len(hide))
with open(OUT, 'wb') as f:
    f.write(gzip.compress(data, 9, mtime=0))
print('made', OUT, len(data), os.path.getsize(OUT))
