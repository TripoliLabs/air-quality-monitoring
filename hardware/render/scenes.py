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
    'leaf2': '#3d5a2c', 'leaf3': '#6b8a3e', 'terra': '#b5653a', 'bloom': '#c4397a', 'cable': '#151515',
    'tyre': '#1b1b1b', 'chair': '#eceae4', 'cloth1': '#3e6fa8', 'cloth2': '#e8d25a', 'cloth3': '#d8d4cc',
    'car1': '#c8c9cb', 'car2': '#f3f2ee', 'car3': '#8f1d1d', 'car4': '#1f2a3a', 'car5': '#d9b84a', 'car6': '#4b5157',
    'bark': '#5b4632',
})
PBR.update({
    'plaster': (0.9, 0, 0), 'plaster2': (0.9, 0, 0), 'plaster3': (0.85, 0, 0), 'asphalt': (0.92, 0, 0),
    'paving': (0.8, 0, 0), 'glass': (0.04, 0, 0), 'awning': (0.8, 0, 0), 'awning2': (0.8, 0, 0),
    'steel': (0.4, 0.7, 0), 'tank_b': (0.45, 0, 0.1), 'tank_blue': (0.45, 0, 0.1), 'tank_w': (0.5, 0, 0),
    'sea': (0.05, 0, 0), 'roofc': (0.9, 0, 0), 'shutter': (0.45, 0.6, 0), 'sign': (0.5, 0, 0),
    'wood': (0.7, 0, 0), 'leaf': (0.7, 0, 0), 'curb': (0.85, 0, 0),
    'leaf2': (0.7, 0, 0), 'leaf3': (0.7, 0, 0), 'terra': (0.85, 0, 0), 'bloom': (0.7, 0, 0),
    'cable': (0.5, 0, 0), 'tyre': (0.8, 0, 0), 'chair': (0.4, 0, 0), 'cloth1': (0.9, 0, 0),
    'cloth2': (0.9, 0, 0), 'cloth3': (0.9, 0, 0), 'car1': (0.25, 0.8, 0.3), 'car2': (0.25, 0.1, 0.3),
    'car3': (0.25, 0.1, 0.3), 'car4': (0.25, 0.5, 0.3), 'car5': (0.25, 0.1, 0.3), 'car6': (0.25, 0.7, 0.3),
    'bark': (0.9, 0, 0),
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
    sc.cycles.samples = 48 if PREVIEW else 512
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


def persp_camera(loc, target, lens=50, focus=None, fstop=2.8, res=(2880, 1800)):
    sc = bpy.context.scene
    sc.render.resolution_x, sc.render.resolution_y = res
    sc.render.resolution_percentage = 32 if PREVIEW else 100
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


_N = [0]


def placed(name, loc, yaw=0.0):
    """A group with its own origin and heading, so props are modelled in local units."""
    _N[0] += 1
    e = group(f'{name}{_N[0]}')
    e.location = loc
    e.rotation_euler = (0, 0, yaw)
    return f'{name}{_N[0]}'


def blob(g, r, loc, color, scale=(1, 1, 1), rough=0.35, seed=0):
    """A lumpy leafy mass: an icosphere pushed about by noise."""
    bpy.ops.mesh.primitive_ico_sphere_add(radius=r, location=loc, subdivisions=4)
    o = bpy.context.active_object
    o.scale = scale
    tex = bpy.data.textures.new(f'n{seed}', 'CLOUDS')
    tex.noise_scale = r * 0.55             # lumps about half the blob's size (units are mm)
    tex.noise_depth = 2
    md = o.modifiers.new('d', 'DISPLACE')
    md.texture = tex
    md.strength = r * rough
    md.texture_coords = 'GLOBAL'
    sub = o.modifiers.new('s', 'SUBSURF')
    sub.levels = sub.render_levels = 1
    bpy.ops.object.shade_smooth()
    return _finish(o, color, g)


def car(loc, yaw, color):
    g = placed('car', loc, yaw)
    box(g, (4300, 1780, 640), (0, 0, 640), color, bevel=150)
    box(g, (2250, 1640, 600), (-250, 0, 1200), color, bevel=180)
    box(g, (2150, 1660, 470), (-250, 0, 1200), 'glass', bevel=120)          # windows
    box(g, (60, 1500, 420), (1000, 0, 1150), 'glass', rot=(0, math.radians(-35), 0))  # windscreen
    for x in (-1350, 1350):
        for y in (-790, 790):
            cyl(g, 330, 230, (x, y, 330), 'tyre', rot=(math.radians(90), 0, 0), verts=32)
    return g


def tree(loc, h=5200, crown=2000, seed=0):
    g = placed('tree', loc)
    rnd = random.Random(seed)
    cyl(g, 140, h, (0, 0, h / 2), 'bark', verts=16)
    for k in range(5):
        a = rnd.uniform(0, 2 * math.pi)
        d = rnd.uniform(0, crown * 0.55)
        blob(g, crown * rnd.uniform(0.55, 0.8), (math.cos(a) * d, math.sin(a) * d, h + rnd.uniform(-300, 700)),
             rnd.choice(['leaf', 'leaf2', 'leaf3']), scale=(1, 1, 0.8), seed=seed * 10 + k)
    return g


def potted(g, loc, kind='bush', seed=0):
    x, y, z = loc
    if kind == 'tall':
        cyl(g, 170, 380, (x, y, z + 190), 'terra', verts=32)
        rnd = random.Random(seed)
        for k in range(9):
            a = k / 9 * 2 * math.pi
            box(g, (55, 12, 700 + rnd.uniform(-150, 250)), (x + math.cos(a) * 60, y + math.sin(a) * 60, z + 700),
                'leaf3', rot=(rnd.uniform(-0.25, 0.25), rnd.uniform(-0.25, 0.25), a))
    else:
        cyl(g, 210, 330, (x, y, z + 165), 'terra', verts=32)
        blob(g, 330, (x, y, z + 560), 'leaf' if kind == 'bush' else 'leaf2', seed=seed)
        if kind == 'flower':
            rnd = random.Random(seed)
            for k in range(14):
                a, b = rnd.uniform(0, 6.28), rnd.uniform(0.2, 1.3)
                sphere(g, 42, (x + 300 * math.cos(a) * math.sin(b), y + 300 * math.sin(a) * math.sin(b),
                               z + 560 + 300 * math.cos(b)), 'bloom')


def cable(g, a, b, sag=900, r=9):
    a, b = Vector(a), Vector(b)
    pts = [a.lerp(b, t) - Vector((0, 0, sag * 4 * t * (1 - t))) for t in [i / 8 for i in range(9)]]
    return wire(g, pts, 'cable', r)


def chair(g, loc, yaw=0.0):
    c = placed('chair', loc, yaw)
    box(c, (460, 460, 40), (0, 0, 440), 'chair', bevel=15)
    box(c, (460, 40, 460), (0, 210, 680), 'chair', bevel=15, rot=(math.radians(-8), 0, 0))
    for x in (-200, 200):
        for y in (-200, 200):
            cyl(c, 18, 440, (x, y, 220), 'chair', verts=12)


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
    # generator cables tied to the lamp post, a tree, a plant by a shop door
    for (a, b, sag) in (((-7000, lamp_y + 3500, 5400), (0, lamp_y + 50, 6400), 700),
                        ((0, lamp_y + 50, 6300), (7500, lamp_y + 3500, 5800), 800),
                        ((-6000, lamp_y + 3500, 6600), (6500, lamp_y + 3500, 7200), 1500),
                        ((0, lamp_y + 50, 6100), (2500, lamp_y - 14000, 7000), 1200)):
        cable('scene', a, b, sag=sag, r=11)
    tree((-6200, lamp_y + 2400, 150), h=4300, crown=1700, seed=21)
    potted('scene', (2200, lamp_y + 3000, 150), 'bush', seed=4)
    potted('scene', (2800, lamp_y + 3100, 150), 'flower', seed=6)
    sky(sun_elev=30, sun_rot=205, strength=1.0, exposure=-3.4)
    texture_rough_materials()
    focus = Vector((0, -20, 3200 + 70))
    persp_camera((520, -1050, 3020), (-40, 0, 3290), lens=45, focus=focus, fstop=1.8)
    render_scene('scene_street')


def scene_roof():
    """The gateway at the edge of a roof, five floors above a street."""
    build_gateway(mast=True)
    root = root_all('gw_root')
    group('scene')
    EDGE = -3000                       # the roof's street edge (outer face of the parapet)
    ST = -15000                        # street level
    # the gateway's pole is clamped to the outside of the parapet, over the street
    MAST = 1250                        # gateway bottom, above the roof
    py = GW_BACK + 6.4 + 22 + 25
    pole_y = EDGE - 70
    gx, gy = 0, pole_y + py
    root.location = (gx, gy, MAST)
    root.rotation_euler = (0, 0, math.pi)          # faces back over the roof
    cyl('scene', 25, MAST - 640 + 600, (gx, pole_y, (MAST - 640 - 600) / 2), 'pole', verts=48)
    for z in (300, 850):
        box('scene', (120, 90, 60), (gx, EDGE - 30, z), 'steel')
    # this roof: slab, parapets, tanks, solar heater, dish, AC
    box('scene', (14000, 11000, 300), (1000, EDGE + 5500, -150), 'roofc')
    box('scene', (14000, 220, 1050), (1000, EDGE + 110, 525), 'plaster3', bevel=6)
    for sx in (-6000, 8000):
        box('scene', (220, 11000, 1050), (sx, EDGE + 5500, 525), 'plaster3', bevel=6)
    box('scene', (14000, 11000 + 400, ST * -1 - 300), (1000, EDGE + 5500, ST / 2 - 150), 'plaster')   # the building
    for (tx, ty, col) in ((-2600, 600, 'tank_b'), (-1200, 900, 'tank_blue'), (-2000, 2300, 'tank_b')):
        for lx in (-450, 450):
            for ly in (-450, 450):
                box('scene', (50, 50, 700), (tx + lx, ty + ly, 350), 'steel')
        cyl('scene', 560, 1350, (tx, ty, 700 + 675), col, verts=64)
        cyl('scene', 580, 60, (tx, ty, 700 + 1380), col, verts=64)
        cyl('scene', 130, 60, (tx, ty, 700 + 1420), col, verts=32)
    box('scene', (1900, 1100, 70), (2800, 1500, 1100), 'panel', rot=(math.radians(-40), 0, 0))
    cyl('scene', 230, 1900, (2800, 2100, 1600), 'tank_w', rot=(0, math.radians(90), 0))
    for lx in (-800, 800):
        box('scene', (50, 50, 1500), (2800 + lx, 2000, 750), 'steel')
    box('scene', (850, 320, 600), (4800, -1800, 300), 'tank_w', bevel=10)
    # the street below: pavements, road, lane marks
    box('scene', (80000, 2600, 150), (0, EDGE - 1300, ST - 75), 'paving')
    box('scene', (80000, 220, 170), (0, EDGE - 2600, ST - 65), 'curb', bevel=10)
    box('scene', (80000, 9000, 20), (0, EDGE - 7100, ST - 160), 'asphalt')
    for x in range(-36000, 36000, 6000):
        box('scene', (3000, 140, 6), (x, EDGE - 7100, ST - 148), 'tank_w')
    box('scene', (80000, 220, 170), (0, EDGE - 11600, ST - 65), 'curb', bevel=10)
    box('scene', (80000, 2600, 150), (0, EDGE - 12900, ST - 75), 'paving')
    # cars: moving both ways, a few parked against the kerb
    rnd = random.Random(4)
    cols = ['car1', 'car2', 'car3', 'car4', 'car5', 'car6', 'car2', 'car1']
    for k, x in enumerate((-15000, -7600, -1500, 5200, 13500)):
        car((x + rnd.uniform(-900, 900), EDGE - 5900, ST - 150), 0, cols[k % 8])
    for k, x in enumerate((-11000, -3800, 2600, 9800)):
        car((x + rnd.uniform(-900, 900), EDGE - 9300, ST - 150), math.pi, cols[(k + 3) % 8])
    for k, x in enumerate((-9500, -4800, 6200, 11000)):
        car((x, EDGE - 3500, ST - 150), 0, cols[(k + 5) % 8])
    for x in (-12000, -2500, 8000):
        tree((x, EDGE - 1100, ST), h=4200, crown=1900, seed=int(x) % 97)
    for x in (-7000, 3500, 14000):
        tree((x, EDGE - 12700, ST), h=4600, crown=2100, seed=int(x) % 89)
    # the other side of the street, facing us, with tanks on its roofs
    g = placed('opp', (0, EDGE - 14200, 0), math.pi)
    xs = [-30000, -17500, -6500, 4000, 15500, 30000]
    for k in range(len(xs) - 1):
        top = ST + rnd.choice([11000, 14000, 17000, 20000])
        facade(g, xs[k] + 150, xs[k + 1] - 150, 0, ST, top, rnd.choice(['plaster', 'plaster2', 'plaster3']),
               seed=30 + k, shops=True, depth=12000)
        for t in range(rnd.randint(2, 4)):
            tx, ty = rnd.uniform(xs[k] + 1500, xs[k + 1] - 1500), rnd.uniform(2500, 9000)
            cyl(g, 560, 1350, (tx, ty, top + 200 + 675), rnd.choice(['tank_b', 'tank_blue', 'tank_w']), verts=40)
    # generator cables slung across the street
    for k, (x0, x1, z0, z1) in enumerate(((-9000, -6000, -4200, -5200), (-4000, -2500, -3800, -6000),
                                          (1500, 3500, -4500, -4800), (5000, 9000, -3600, -5600),
                                          (-1000, 1000, -5200, -6400))):
        cable('scene', (x0, EDGE - 30, z0), (x1, EDGE - 14200, z1), sag=1400 + 300 * k, r=14)
    # the city beyond, then the sea
    for i in range(70):
        bx = rnd.uniform(-90000, 90000)
        by = rnd.uniform(-35000, -140000)
        w_, d_, h_ = rnd.uniform(9000, 18000), rnd.uniform(9000, 16000), rnd.uniform(-9000, 3000)
        box('scene', (w_, d_, 30000 + h_), (bx, by, h_ / 2 - 15000), rnd.choice(['plaster', 'plaster2', 'plaster3']), bevel=40)
        for k in range(rnd.randint(1, 3)):
            cyl('scene', 560, 1350, (bx + rnd.uniform(-3000, 3000), by + rnd.uniform(-3000, 3000), h_ + 675),
                rnd.choice(['tank_b', 'tank_blue', 'tank_w']), verts=24)
    box('scene', (3_000_000, 1_500_000, 10), (0, -900_000, -16000), 'sea')
    sky(sun_elev=32, sun_rot=200, strength=1.0, exposure=-3.0)
    texture_rough_materials()
    gw_c = Vector((gx, gy, MAST + 130))
    persp_camera((gx + 700, EDGE + 420, 2650), (gx - 400, EDGE - 5200, -11000), lens=24, focus=gw_c, fstop=8)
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
    facade('scene', -9000, 12000, post_y + 1500, 0, 15500, 'plaster', seed=21, shops=True, balconies=False)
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
    # life on the balcony: pots, a chair, washing, bougainvillea from the floor above
    potted('scene', (-750, post_y + 520, bal_z), 'bush', seed=3)
    potted('scene', (650, post_y + 430, bal_z), 'flower', seed=5)
    potted('scene', (1250, post_y + 760, bal_z), 'tall', seed=7)
    potted('scene', (-1500, post_y + 900, bal_z), 'flower', seed=9)
    chair('scene', (300, post_y + 1100, bal_z), math.radians(200))
    line_z = bal_z + 2000
    cable('scene', (-2200, post_y + 1350, line_z), (2900, post_y + 1350, line_z), sag=90, r=4)
    for k, (x, col, h) in enumerate(((-1400, 'cloth1', 650), (-700, 'cloth3', 520), (100, 'cloth2', 600),
                                     (900, 'cloth1', 480), (1700, 'cloth3', 640))):
        sag_here = 90 * 4 * ((x + 2200) / 5100) * (1 - (x + 2200) / 5100)
        box('scene', (520, 12, h), (x, post_y + 1350, line_z - sag_here - h / 2), col)
    rnd = random.Random(12)
    for k in range(9):
        x = rnd.uniform(-1600, 1600)
        blob('scene', rnd.uniform(260, 420), (x, post_y + rnd.uniform(150, 900), bal_z + rnd.uniform(2450, 3100)),
             'bloom' if k % 3 else 'leaf2', rough=0.5, seed=100 + k)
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
