# Third-party notices

## SUCC (SurfsUp Character Controller)

- Source: https://github.com/bearlikelion/SUCC
- Docs: https://bearlikelion.github.io/SUCC/
- License: MIT (text below)

### What was ported

`packages/shared/src/movement/` is a TypeScript port of SUCC's movement model, with
values converted from metres to Quake units (SUCC's own factor, 39.37 units per metre):

- `addons/SUCC/scripts/succ.gd`: friction on horizontal speed, ground acceleration, air
  acceleration with the 30-unit wish cap, the jump impulse derived from jump height and
  gravity (with the half-step gravity decay on the jump tick), crouch speed scaling on
  the speed cap, the air-duck origin raise with its below-the-feet clearance check on
  unduck, snapping down onto ground when walking down steps (`_step_down`), stair view
  smoothing that only applies to flat treads, and the per-axis velocity clamp.
- `addons/SUCC/scripts/succ_config.gd`: the set of tunables and their meanings.
- `addons/SUCC/resources/goldsrc.tres`: the values behind the `goldsrc` preset
  (320 max speed, 800 gravity, 45-unit jump, 10 accelerate, 10 air accelerate, 4
  friction, 100 stop speed, 30 air wish cap, 18 step, 72/36 hulls, 32 width, 64/30 eye
  heights, 85/170 u/s crouch view speeds, 2000 per-axis velocity clamp).

Godot's `move_and_slide` was not ported. Collision response is written from the
published Quake / Half-Life SDK algorithms (`PM_FlyMove`, `PM_WalkMove`,
`PM_ClipVelocity`, `PM_CategorizePosition`, `PM_Duck`, `PM_PreventMegaBunnyJumping`) on
top of this project's own `traceBox`. No Quake or Half-Life source code was copied.

The optional air control (`MovementConfig.airControl`) follows the CPMA
`pm_aircontrol` formula as it is widely published in GPL Quake-derived games
(Xonotic, Warsow): turn the horizontal velocity toward the wish direction by
`32 * aircontrol * dot^2 * dt` and renormalize to the old speed. It is a fresh
implementation of that formula, not copied code.

### License

The repository-root `LICENSE` file reads as follows. The copy shipped inside the addon
(`addons/SUCC/LICENSE`) is identical except that its copyright line reads
`Copyright (c) 2026 Mark Arneman <arneman.me>`.

```
MIT License

Copyright (c) 2026 Mark

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Fonts: Rubik and Rubik Wet Paint

Bundled with the client through `@fontsource-variable/rubik` and
`@fontsource/rubik-wet-paint`, under the SIL Open Font License 1.1.

- Rubik: Copyright 2015 The Rubik Project Authors (https://github.com/googlefonts/rubik)
- Rubik Wet Paint: Copyright 2020 The Rubik Filtered Project Authors (https://github.com/NaN-xyz/Rubik-Filtered)

```
-----------------------------------------------------------
SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007
-----------------------------------------------------------

PREAMBLE
The goals of the Open Font License (OFL) are to stimulate worldwide
development of collaborative font projects, to support the font creation
efforts of academic and linguistic communities, and to provide a free and
open framework in which fonts may be shared and improved in partnership
with others.

The OFL allows the licensed fonts to be used, studied, modified and
redistributed freely as long as they are not sold by themselves. The
fonts, including any derivative works, can be bundled, embedded, 
redistributed and/or sold with any software provided that any reserved
names are not used by derivative works. The fonts and derivatives,
however, cannot be released under any other type of license. The
requirement for fonts to remain under this license does not apply
to any document created using the fonts or their derivatives.

DEFINITIONS
"Font Software" refers to the set of files released by the Copyright
Holder(s) under this license and clearly marked as such. This may
include source files, build scripts and documentation.

"Reserved Font Name" refers to any names specified as such after the
copyright statement(s).

"Original Version" refers to the collection of Font Software components as
distributed by the Copyright Holder(s).

"Modified Version" refers to any derivative made by adding to, deleting,
or substituting -- in part or in whole -- any of the components of the
Original Version, by changing formats or by porting the Font Software to a
new environment.

"Author" refers to any designer, engineer, programmer, technical
writer or other person who contributed to the Font Software.

PERMISSION & CONDITIONS
Permission is hereby granted, free of charge, to any person obtaining
a copy of the Font Software, to use, study, copy, merge, embed, modify,
redistribute, and sell modified and unmodified copies of the Font
Software, subject to the following conditions:

1) Neither the Font Software nor any of its individual components,
in Original or Modified Versions, may be sold by itself.

2) Original or Modified Versions of the Font Software may be bundled,
redistributed and/or sold with any software, provided that each copy
contains the above copyright notice and this license. These can be
included either as stand-alone text files, human-readable headers or
in the appropriate machine-readable metadata fields within text or
binary files as long as those fields can be easily viewed by the user.

3) No Modified Version of the Font Software may use the Reserved Font
Name(s) unless explicit written permission is granted by the corresponding
Copyright Holder. This restriction only applies to the primary font name as
presented to the users.

4) The name(s) of the Copyright Holder(s) or the Author(s) of the Font
Software shall not be used to promote, endorse or advertise any
Modified Version, except to acknowledge the contribution(s) of the
Copyright Holder(s) and the Author(s) or with their explicit written
permission.

5) The Font Software, modified or unmodified, in part or in whole,
must be distributed entirely under this license, and must not be
distributed under any other license. The requirement for fonts to
remain under this license does not apply to any document created
using the Font Software.

TERMINATION
This license becomes null and void if any of the above conditions are
not met.

DISCLAIMER
THE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT
OF COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL THE
COPYRIGHT HOLDER BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
INCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL
DAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM
OTHER DEALINGS IN THE FONT SOFTWARE.
```
