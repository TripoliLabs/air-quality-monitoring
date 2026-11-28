# Atrigrid placement scenes: a node on a street lamp post, the gateway on a
# Tripoli rooftop, a node on a shop's balcony. Cycles, physical sky and sun.
#   blender -b --python scenes.py -- <cad_dir> <out_dir> <node.py> street|roof|balcony [--preview]
import bpy, sys, math, os, random
from mathutils import Vector

ARGV = sys.argv[sys.argv.index('--') + 1:]
NODE_PY = ARGV[2]
SCENES = [a for a in ARGV[3:] if not a.startswith('--')]
PREVIEW = '--preview' in ARGV
sys.argv = [sys.argv[0], '--', ARGV[0], ARGV[1]]
exec(open(NODE_PY).read().split("if __name__ == '__main__':")[0])

PAL.update({
    'plaster': '#d9c9ab', 'plaster2': '#cbb894', 'plaster3': '#e3d8c3', 'asphalt': '#3b3e41', 'paving': '#bdb4a3',
    'glass': '#24313b', 'awning': '#9d3029', 'awning2': '#2f6b52', 'steel': '#5c6269', 'tank_b': '#1d2125',
    'tank_blue': '#2d5f92', 'tank_w': '#e8e6df', 'sea': '#3f7fa4', 'roofc': '#b8b0a2', 'shutter': '#8e949a',
    'sign': '#f2efe8', 'wood': '#7a5638', 'leaf': '#4d6b3a', 'curb': '#a9a296',
})
PBR.update({
    'plaster': (0.9, 0, 0), 'plaster2': (0.9, 0, 0), 'plaster3': (0.85, 0, 0), 'asphalt': (0.92, 0, 0),
    'paving': (0.8, 0, 0), 'glass': (0.04, 0, 0), 'awning': (0.8, 0, 0), 'awning2': (0.8, 0, 0),
    'steel': (0.4, 0.7, 0), 'tank_b': (0.45, 0, 0.1), 'tank_blue': (0.45, 0, 0.1), 'tank_w': (0.5, 0, 0),
    'sea': (0.05, 0, 0), 'roofc': (0.9, 0, 0), 'shutter': (0.45, 0.6, 0), 'sign': (0.5, 0, 0),
    'wood': (0.7, 0, 0), 'leaf': (0.7, 0, 0), 'curb': (0.85, 0, 0),
})
ROUGH = {'plaster', 'plaster2', 'plaster3', 'asphalt', 'paving', 'roofc', 'concrete', 'curb'}


def texture_rough_materials():
    """Weathered render and concrete: a noise-driven bump and a slight colour variation."""
    for name, m in MATS.items():
        if name not in ROUGH:
            continue
        nt = m.node_tree
        b = nt.nodes.get('Principled BSDF')
        tc = nt.nodes.new('ShaderNodeTexCoord')
        noise = nt.nodes.new('ShaderNodeTexNoise')
        noise.inputs['Scale'].default_value = 0.004 if name != 'asphalt' else 0.02
        noise.inputs['Detail'].default_value = 8
        nt.links.new(tc.outputs['Object'], noise.inputs['Vector'])
        bump = nt.nodes.new('ShaderNodeBump')
        bump.inputs['Strength'].default_value = 0.25
        bump.inputs['Distance'].default_value = 2.0
        nt.links.new(noise.outputs['Fac'], bump.inputs['Height'])
        nt.links.new(bump.outputs['Normal'], b.inputs['Normal'])
        mixc = nt.nodes.new('ShaderNodeMix')
        mixc.data_type = 'RGBA'
        mixc.inputs['Factor'].default_value = 0.18
        base = b.inputs['Base Color'].default_value[:]
        mixc.inputs[6].default_value = base
        mixc.inputs[7].default_value = tuple(v * 0.8 for v in base[:3]) + (1,)
        nt.links.new(noise.outputs['Fac'], mixc.inputs['Factor'])
        nt.links.new(mixc.outputs[2], b.inputs['Base Color'])


def sky(sun_elev, sun_rot, strength=1.0, exposure=0.0):
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    prefs = bpy.context.preferences.addons['cycles'].preferences
    prefs.compute_device_type = 'OPTIX'
    prefs.get_devices()
    for d in prefs.devices:
        d.use = d.type == 'OPTIX'
    sc.cycles.device = 'GPU'
    sc.cycles.samples = 48 if PREVIEW else 320
    sc.cycles.use_denoising = True
    sc.cycles.denoiser = 'OPTIX'
    sc.render.film_transparent = False
    sc.render.image_settings.file_format = 'PNG'
    sc.render.image_settings.color_mode = 'RGB'
    sc.view_settings.view_transform = 'AgX'
    sc.view_settings.look = 'AgX - Medium High Contrast'
    sc.view_settings.exposure = exposure
    sc.unit_settings.scale_length = 0.001
    w = sc.world or bpy.data.worlds.new('w')
    sc.world = w
    w.use_nodes = True
    nt = w.node_tree
    nt.nodes.clear()
    sk = nt.nodes.new('ShaderNodeTexSky')
    sk.sky_type = 'NISHITA'
    sk.sun_elevation = math.radians(sun_elev)
    sk.sun_rotation = math.radians(sun_rot)
    sk.sun_disc = True
    sk.sun_intensity = 1.0
    bg = nt.nodes.new('ShaderNodeBackground')
    bg.inputs['Strength'].default_value = strength
    out = nt.nodes.new('ShaderNodeOutputWorld')
    nt.links.new(sk.outputs['Color'], bg.inputs['Color'])
    nt.links.new(bg.outputs['Background'], out.inputs['Surface'])


def persp_camera(loc, target, lens=50, focus=None, fstop=2.8, res=(1800, 1125)):
    sc = bpy.context.scene
    sc.render.resolution_x, sc.render.resolution_y = res
    sc.render.resolution_percentage = 50 if PREVIEW else 100
    cam = bpy.data.cameras.new('cam')
    cam.lens = lens
    cam.clip_start = 10
    cam.clip_end = 1e7
    co = bpy.data.objects.new('cam', cam)
    sc.collection.objects.link(co)
    co.location = loc
    co.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
    if focus is not None:
        cam.dof.use_dof = True
        cam.dof.focus_distance = (Vector(focus) - Vector(loc)).length
        cam.dof.aperture_fstop = fstop
    sc.camera = co
    return co


def root_all(name='node_root'):
    """Parent every top-level group so the whole assembly can be placed."""
    r = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(r)
    for k, e in GROUPS.items():
        if e.parent is None:
            e.parent = r
    return r


def facade(g, x0, x1, y, z0, z1, color='plaster', floor_h=3100, bay=2600, seed=1, shops=False,
           balconies=True, depth=900):
    """A Tripoli apartment block's street face (facing -y): plaster, recessed
    windows with frames and shutters, balconies with railings, AC units."""
    rnd = random.Random(seed)
    box(g, (x1 - x0, depth, z1 - z0), ((x0 + x1) / 2, y + depth / 2, (z0 + z1) / 2), color, bevel=6)
    n_bays = int((x1 - x0) // bay)
    floors = int((z1 - z0) // floor_h)
    for f in range(floors):
        zf = z0 + f * floor_h
        if shops and f == 0:
            continue
        if f > 0:
            box(g, (x1 - x0 + 40, 60, 90), ((x0 + x1) / 2, y - 25, zf), 'plaster3')       # floor band
        for i in range(n_bays):
            cx = x0 + bay * (i + 0.5)
            if rnd.random() < 0.12:
                continue
            ww, wh = 1100, 1450
            wz = zf + 950 + wh / 2
            box(g, (ww + 140, 40, wh + 140), (cx, y - 15, wz), 'plaster3', bevel=4)           # frame
            box(g, (ww, 60, wh), (cx, y + 5, wz), 'glass')                                   # glass (recessed)
            if rnd.random() < 0.55:                                                         # shutter half down
                sh = wh * rnd.uniform(0.25, 0.8)
                box(g, (ww, 30, sh), (cx, y - 30, wz + wh / 2 - sh / 2), 'shutter')
            if balconies and f > 0 and rnd.random() < 0.6:
                bw = 1900
                box(g, (bw, 900, 140), (cx, y - 450, zf + 70), 'plaster3', bevel=8)          # slab
                for k in range(15):
                    bx = cx - bw / 2 + 60 + k * (bw - 120) / 14
                    box(g, (20, 20, 950), (bx, y - 880, zf + 140 + 475), 'steel')
                box(g, (bw, 50, 40), (cx, y - 880, zf + 140 + 960), 'steel')
                if rnd.random() < 0.5:                                                       # AC unit
                    box(g, (800, 300, 550), (cx + bw / 2 - 450, y - 300, zf + 140 + 275), 'tank_w', bevel=10)
            elif rnd.random() < 0.3:
                box(g, (800, 320, 560), (cx + 820, y - 160, zf + 700), 'tank_w', bevel=10)
    box(g, (x1 - x0 + 200, depth + 200, 180), ((x0 + x1) / 2, y + depth / 2, z1 + 90), 'plaster3')  # parapet cap


def scene_street():
    global_pole = 45.0
    build(False)
    root = root_all()
    group('scene')
    # the node sits on the lamp post at ~3.2 m, facing the street
    root.location = (0, 0, 3200)
    lamp_y = BD / 2 + 16 + 45 + 0.6
    # lamp post (round steel, flared base, curved arm, luminaire)
    cyl('scene', 45, 3200 + 5200, (0, lamp_y, (3200 + 5200) / 2 - 1000 + 150), 'steel', verts=48)
    cyl('scene', 90, 600, (0, lamp_y, 150 + 300), 'steel', verts=48)
    for z in (3200 + 14, 3200 + UH1 - 14):
        torus('scene', 47, 1.8, (0, lamp_y, z), 'grey_d')
    arm_top = 3200 + 5200 - 1000 + 150
    wire('scene', [Vector((0, lamp_y, arm_top - 200)), Vector((0, lamp_y - 200, arm_top + 250)),
                   Vector((0, lamp_y - 900, arm_top + 350)), Vector((0, lamp_y - 1700, arm_top + 200))], 'steel', 32)
    box('scene', (420, 700, 120), (0, lamp_y - 1900, arm_top + 140), 'steel', bevel=20)
    # sidewalk, curb, road
    box('scene', (40000, 4200, 150), (0, lamp_y + 1500, 75), 'paving')
    box('scene', (40000, 220, 170), (0, lamp_y - 700, 85), 'curb', bevel=10)
    box('scene', (40000, 16000, 20), (0, lamp_y - 8800, -10), 'asphalt')
    for x in range(-18000, 18000, 6000):
        box('scene', (3000, 140, 6), (x, lamp_y - 6500, 3), 'tank_w')                     # lane marks
    # buildings: the street face behind the sidewalk, and the other side far behind the camera view
    facade('scene', -21000, -4000, lamp_y + 3600, 150, 19000, 'plaster', seed=3, shops=True)
    facade('scene', -3600, 9000, lamp_y + 3600, 150, 22300, 'plaster2', seed=5, shops=True)
    facade('scene', 9400, 26000, lamp_y + 3600, 150, 16000, 'plaster', seed=8, shops=True)
    for x0, x1, c in ((-21000, -4000, 'awning'), (-3600, 9000, 'awning2'), (9400, 26000, 'awning')):
        for sx in range(int(x0) + 600, int(x1) - 2600, 4200):
            box('scene', (3000, 120, 2600), (sx + 1500, lamp_y + 3560, 1600), 'shutter')        # rolling shutters
            o = box('scene', (3300, 1300, 60), (sx + 1500, lamp_y + 3000, 3150), c, rot=(math.radians(-14), 0, 0))
    # a second lamp post far down the street
    cyl('scene', 45, 8400, (-14000, lamp_y, 4200), 'steel', verts=32)
    sky(sun_elev=30, sun_rot=205, strength=1.0, exposure=-3.4)
    texture_rough_materials()
    focus = Vector((0, -20, 3200 + 70))
    persp_camera((520, -1050, 3020), (-40, 0, 3290), lens=45, focus=focus, fstop=1.8)
    render_scene('scene_street')


def scene_roof():
    build_gateway(mast=True)
    root = root_all('gw_root')
    group('scene')
    roof_z = 0
    root.location = (0, 0, 1400)               # gateway bottom 1.4 m above the roof
    # the mast from build_gateway runs from z=-640..760 local; extend to the roof with a base plate
    py = GW_BACK + 6.4 + 22 + 25
    cyl('scene', 25, 1400 - 640 + 10, (0, py, (1400 - 640) / 2 + 5), 'pole', verts=48)
    box('scene', (420, 420, 20), (0, py, 10), 'steel')
    # roof slab, parapet
    box('scene', (14000, 11000, 300), (1000, 2500, -150), 'roofc')
    for (sx, sy, w_, d_) in ((1000, -3000, 14000, 220), (1000, 8000, 14000, 220), (-6000, 2500, 220, 11000), (8000, 2500, 220, 11000)):
        box('scene', (w_, d_, 1050), (sx, sy, 525), 'plaster3', bevel=6)
    # water tanks on a steel stand, a solar water heater, a satellite dish, AC units
    for i, (tx, ty, col) in enumerate(((-2300, 2600, 'tank_b'), (-900, 3000, 'tank_blue'), (-1700, 4300, 'tank_b'))):
        for lx in (-450, 450):
            for ly in (-450, 450):
                box('scene', (50, 50, 700), (tx + lx, ty + ly, 350), 'steel')
        cyl('scene', 560, 1350, (tx, ty, 700 + 675), col, verts=64)
        cyl('scene', 580, 60, (tx, ty, 700 + 1380), col, verts=64)
        cyl('scene', 130, 60, (tx, ty, 700 + 1420), col, verts=32)
    sh = box('scene', (1900, 1100, 70), (2600, 4300, 1100), 'panel', rot=(math.radians(-40), 0, 0))
    cyl('scene', 230, 1900, (2600, 4900, 1600), 'tank_w', rot=(0, math.radians(90), 0))
    for lx in (-800, 800):
        box('scene', (50, 50, 1500), (2600 + lx, 4800, 750), 'steel')
    bpy.ops.mesh.primitive_uv_sphere_add(radius=480, location=(-4600, 600, 1500), segments=48, ring_count=24)
    dish = bpy.context.active_object
    dish.scale = (1, 0.25, 1)
    dish.rotation_euler = (math.radians(-20), 0, math.radians(30))
    _finish(dish, 'tank_w', 'scene')
    cyl('scene', 30, 1400, (-4600, 800, 700), 'steel')
    box('scene', (850, 320, 600), (6200, 7300, 300), 'tank_w', bevel=10)
    # the city around: neighbouring rooftops, then the sea and the horizon
    rnd = random.Random(11)
    for i in range(46):
        bx = rnd.uniform(-60000, 60000)
        by = rnd.uniform(15000, 90000)
        if abs(bx) < 9000 and by < 22000:
            continue
        w_, d_, h_ = rnd.uniform(9000, 18000), rnd.uniform(9000, 16000), rnd.uniform(-9000, -500)
        box('scene', (w_, d_, 22000 + h_), (bx, by, h_ / 2 - 11000), rnd.choice(['plaster', 'plaster2', 'plaster3']), bevel=40)
        for k in range(rnd.randint(1, 3)):
            cyl('scene', 560, 1350, (bx + rnd.uniform(-3000, 3000), by + rnd.uniform(-3000, 3000), h_ + 675), rnd.choice(['tank_b', 'tank_blue', 'tank_w']), verts=24)
    box('scene', (2_000_000, 1_500_000, 10), (0, 900_000, -12000), 'sea')
    sky(sun_elev=8, sun_rot=255, strength=1.0, exposure=-2.6)
    texture_rough_materials()
    gw_c = Vector((0, 0, 1400 + 150))
    persp_camera((900, -1500, 1700), (-120, 400, 1620), lens=30, focus=gw_c, fstop=2.4)
    render_scene('scene_roof')


def scene_balcony():
    build(True)                      # with its post: here a steel post on the balcony railing
    root = root_all()
    group('scene')
    bal_z = 3300                     # balcony slab top
    root.location = (0, 0, bal_z + 1100)
    post_y = BD / 2 + 16 + 24 + 0.6
    # balcony slab, railing, the post the box is clamped to
    box('scene', (5200, 1500, 160), (600, post_y + 700, bal_z - 80), 'plaster3', bevel=10)
    for k in range(32):
        bx = -1900 + k * 160
        box('scene', (22, 22, 1000), (bx, post_y + 60, bal_z + 500), 'steel')
    box('scene', (5200, 50, 45), (600, post_y + 60, bal_z + 1010), 'steel')
    # the building: shop at street level, balconies above
    facade('scene', -9000, 12000, post_y + 400, 0, 15500, 'plaster', seed=21, shops=True, balconies=False)
    box('scene', (6000, 130, 2800), (600, post_y + 360, 1500), 'shutter')                     # rolling shutter
    box('scene', (6600, 1500, 60), (600, post_y - 300, 3050), 'awning2', rot=(math.radians(-16), 0, 0))
    box('scene', (3800, 90, 650), (600, post_y + 330, 2750 - 400), 'sign', bevel=6)
    box('scene', (300, 2600, 300), (600, post_y - 2000, -100), 'curb')
    box('scene', (40000, 4000, 140), (0, post_y - 1700, -70), 'paving')
    box('scene', (40000, 16000, 20), (0, post_y - 11000, -150), 'asphalt')
    # a potted plant on the balcony
    cyl('scene', 260, 420, (1900, post_y + 650, bal_z + 210), 'wood')
    bpy.ops.mesh.primitive_ico_sphere_add(radius=420, location=(1900, post_y + 650, bal_z + 720), subdivisions=3)
    _finish(bpy.context.active_object, 'leaf', 'scene')
    sky(sun_elev=35, sun_rot=140, strength=1.0, exposure=-3.4)
    texture_rough_materials()
    focus = Vector((0, -20, bal_z + 1100 + 70))
    persp_camera((-650, -1150, bal_z + 1450), (60, 150, bal_z + 1050), lens=40, focus=focus, fstop=1.8)
    render_scene('scene_balcony')


def render_scene(name):
    sc = bpy.context.scene
    sc.render.filepath = os.path.join(OUT, name + ('_preview' if PREVIEW else '') + '.png')
    bpy.ops.render.render(write_still=True)
    print('SCENE', name)


for s_ in SCENES:
    {'street': scene_street, 'roof': scene_roof, 'balcony': scene_balcony}[s_]()
