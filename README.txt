Virtual Lab Tour

RAPID simulation
- public/cells/manifest.json -> "rapid": { "<cell name>": ["CalibData.mod", "Module1.mod"] } plays that RAPID program on the robot inside the cell's .glb.
- Put the .mod files in public/cells/ next to the .glb. You can also load a .mod or .rspag from the cell's panel (menu) on the page.
- Pause / Restart / Speed in the page menu and the headset wrist menu control it.

Cell-4 cycle (public/cells/Positioner.mod): weld side 1, positioner tilts and turns 180 degrees, weld side 2.
Change "entry" in manifest.json to "main" to run only the original Path_10 program.
