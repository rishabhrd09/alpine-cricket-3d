# The people in the crowd

`people.bin` holds the bodies, clothes, hair and hats of the spectators, and `layer00.webp` to `layer10.webp` the pictures on them.

## Where they come from

- Bodies, faces and body shapes: the MakeHuman base mesh and its targets, from https://github.com/makehumancommunity/makehuman. The assets are CC0 1.0.
- Clothes, shoes, hair, eyes, brows and skins: the MakeHuman system assets pack, https://files.makehumancommunity.org/asset_packs/makehuman_system_assets/makehuman_system_assets_cc0.zip, CC0 1.0.
- Caps, sun hats, beanies, scarves, glasses, cups, phones, flags and lap rugs were modelled for this game.

CC0 asks for no credit; it is given here so that anybody can trace the material.

## What is in `people.bin`

The file is one zlib stream. Unpacked, it is a 32-bit little-endian length, a JSON header of that length, then the arrays the header points to. `src/world/crowd-pack.ts` is the reader and the description of the format:

- `outfits`: five sets of clothes, each as a full mesh and a light one;
- `minis`: one mesh for men and one for women, a few hundred triangles a person, for everybody far away;
- `shapes`: joints at rest for each body shape. A mesh stores its vertices once for every shape it can take.

Each vertex knows which part it belongs to (a shirt, a cap, a head of hair), and each person hides the parts they do not wear.
