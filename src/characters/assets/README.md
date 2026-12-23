# Character assets

Everything here is data the game loads at run time; `figure-assets.ts` reads it. Total about 2.3 MB.

| File | What it holds |
| --- | --- |
| `figures.bin` | Deflated pack of all meshes: header (JSON), then quantised vertices, skin weights, shape targets and three levels of detail per part |
| `cloth-*.webp` | Fold maps, one per garment. Four grey pictures one above the other: normal x, normal y, openness, distance to the nearest seam or hem (4 cm full scale) |
| `skin-*.webp` | Face skins relative to their own median tone, stored as the square root of the ratio over 2.25 |
| `face.webp` | Masks over the same area as the skins: brows, beard, lips |
| `eyes.webp` | Five irises side by side |
| `hair.webp` | Hair cards: red is coverage, green is the light on the strands |

## Where it comes from

- Head, hands, arms, eyes, lashes, hair cards, boots, face shape targets, and the skin, eye and hair pictures are made from
  MakeHuman / MPFB community assets, released under CC0 1.0 (public domain). They have been cut, re-proportioned, simplified and re-encoded.
- Garments, pads, gloves, helmet, grille, caps, hat, collar and glasses were modelled for this game: the clothes were draped by a cloth
  simulation over the same body, the kit was built from solid shapes. No outside material is used in them.
- Names, crest and labels are invented and drawn by the game itself.
