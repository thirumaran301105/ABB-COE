import { useEffect } from 'react';
import { initVirtualLab } from './virtualLab';

export default function App() {
  useEffect(() => {
    initVirtualLab();
  }, []);

  return (
    <>
      <div id="panel">
        <h1>ABB Virtual Lab</h1>
        <div id="runui">
          <button id="play">Pause simulation</button>
          <button id="restart">Restart</button>
          <label className="speed-label">
            Speed{' '}
            <select id="speed" defaultValue="1">
              <option value="0.25">0.25×</option>
              <option value="0.5">0.5×</option>
              <option value="1">1×</option>
              <option value="2">2×</option>
              <option value="4">4×</option>
            </select>
          </label>
          <button id="visitor">Walk-only mode</button>
          <button id="gfx">Graphics: High</button>
        </div>
        <p id="msg" />
        <div id="edit">
          <p>
            <b>Click a yellow cell space</b> to upload that cell (<b>.rspag</b> or <b>.glb</b>).{' '}
            <b>Click an orange strip between two cells</b> to upload a fence there. You can also drop a file on a space.
            The spaces and everything beside them grow to fit each cell. The outer walls beside the cells are glass.
          </p>
          <label>
            Lab width, left to right (m){' '}
            <input id="labw" type="number" min="5" step="0.5" />
          </label>
          <br />
          <label>
            Ceiling height (m){' '}
            <input id="ceilh" type="number" min="2.4" max="8" step="0.1" />
          </label>
          <br />
          <label>
            <input id="edgefence" type="checkbox" /> Yellow mesh fence along the cell / pathway edge (as in the real lab)
          </label>
          <br />
          <label>
            Clearance around each cell (m){' '}
            <input id="clear" type="number" min="0" max="5" step="0.25" />
          </label>
          <br />
          <input id="slotfile" type="file" accept=".glb,.rspag" hidden />
          <label className="file">
            Upload several
            <input id="files" type="file" multiple accept=".glb,.rspag" />
          </label>
          <label className="file">
            Upload 2D plan
            <input id="plan" type="file" accept="image/*" />
          </label>
          <button id="top">Top view</button>
          <button id="scalebtn">Set plan scale</button>
          <div id="planui" className="cell" hidden>
            <b>Floor plan</b>
            <label>Width (m) <input id="pw" type="number" step="0.1" min="0.1" /></label>
            <label>Left/right (m) <input id="px" type="number" step="0.1" /></label>
            <label>Front/back (m) <input id="pz" type="number" step="0.1" /></label>
            <label>Turn (°) <input id="prot" type="number" step="1" /></label>
            <label>Opacity <input id="pop" type="number" step="0.1" min="0.1" max="1" /></label>
          </div>
          <button id="save">Save layout</button>
          <label className="file">
            Load layout
            <input id="layout" type="file" accept=".json" />
          </label>
          <div id="cells" />
        </div>
        <p>
          <b>Headset:</b> left stick walks, right stick turns, trigger on the floor teleports. A wrist menu on your left hand
          has Play / Pause, Restart and Speed: point the right controller at it and pull the trigger. Button A = play/pause,
          B = restart.
          <br />
          <b>PC:</b> drag to look, W A S D to walk, Space = play/pause.
        </p>
      </div>
      <button id="menubtn">&#9776; Menu</button>
      <div id="pad">
        <div className="g dp">
          <span />
          <button data-k="KeyW" aria-label="Forward">&#9650;</button>
          <span />
          <button data-k="KeyA" aria-label="Step left">&#9664;</button>
          <button data-k="KeyS" aria-label="Back">&#9660;</button>
          <button data-k="KeyD" aria-label="Step right">&#9654;</button>
        </div>
        <div className="g tr">
          <button data-k="ArrowLeft" aria-label="Turn left">&#10226;</button>
          <button data-k="ArrowRight" aria-label="Turn right">&#10227;</button>
        </div>
      </div>
    </>
  );
}
