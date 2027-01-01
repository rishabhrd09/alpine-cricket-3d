# Character assets

Everything here is data the game loads at run time; `figure-assets.ts` and `figure-people.ts` read it. Total about 6.5 MB.

| File | What it holds |
| --- | --- |
| `figures.bin` | Deflated pack of clothes, kit, hands and boots: header (JSON), then quantised vertices, skin weights and three levels of detail per part |
| `people.bin` | The same kind of pack for heads: one shared head mesh, the shape and the ten facial movements of twenty-two people (sixteen players, three umpires, three women), eyes, lashes, tongue, hair (the teeth are made in `figure-mouth.ts`) |
| `face-<id>.webp` | One skin per person, in full colour. The alpha channel is where the brows are not |
| `cloth-*.webp` | Fold maps, one per garment. Four grey pictures one above the other: normal x, normal y, openness, distance to the nearest seam or hem (4 cm full scale) |
| `fine.webp` | Tiles over 24 mm of skin, one above the other: stubble, longer hairs, pores, clumps. Hairs are coded by rank, so any density is one comparison |
| `relief.webp` | Lines and pores of the skin in millimetres, one above the other: at rest, brow raised, smiling, frowning. Made by a script, nobody's photograph |
| `facemask.webp` | Masks over the face, one above the other: beard, moustache, lips, sun cream |
| `scalp.webp` | Over the head's chart: density of hair with its broken edge, and the height a clipper fade follows |
| `strands.webp` | Hair cards: coverage, light on the strand, strand number. The lower right quarter holds the lashes |
| `iris.webp` | Eight irises |

## Where it comes from

- The shapes of the heads and their facial movements are made from the ICT Face Model (ICT-FaceKit), Copyright (c) 2020 USC Institute
  for Creative Technologies, MIT License (`public/licenses/ICT-FaceKit.txt`, which is served with the game). New proportions were
  drawn for every face, and the surface was carried over to this game's own head mesh.
- Teeth, lashes, hands, arms, boots, and the skin pictures are made from MakeHuman assets (the target library, the system asset pack,
  and from the community's skin packs `indian_skin2e` by cutoff3d and `young_eurasian_female` by onlytheghosts), released under
  CC0 1.0 (public domain). They have been mixed, re-proportioned, simplified, graded and re-encoded. Brows and irises are drawn.
- Nobody in the cast is a real person, and no photograph or scan of a player was used. A player's name in `nations.ts` asks for one of
  these faces with his kind of hair, beard and build, no more.
- Hair (cards, strands, fur layers), stubble, pores and all masks were generated for this game.
- Garments, pads, gloves, helmet, grille, caps, hat, collar and glasses were modelled for this game: the clothes were draped by a cloth
  simulation over the same body, the kit was built from solid shapes. No outside material is used in them.
- Names, crest and labels are invented and drawn by the game itself.
