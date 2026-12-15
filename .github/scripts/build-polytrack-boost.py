"""Build the engine-boost patch for the stock PolyTrack 0.6.3 WebAssembly.

Usage: python3 build-polytrack-boost.py ORIGINAL.wasm OUTPUT.wasm
Requires wabt's wasm2wat and wat2wasm.
"""

from hashlib import sha256
from pathlib import Path
import re
import subprocess
import sys
import tempfile

source, output = map(Path, sys.argv[1:])
expected = "d4ef02676973d41afc34b23b5248f6950b35dc4cc7e3047e3a9c6bd88e4c180e"
if sha256(source.read_bytes()).hexdigest() != expected:
    sys.exit("Expected the stock PolyTrack 0.6.3 physics binary")

with tempfile.TemporaryDirectory() as folder:
    wat = Path(folder) / "physics.wat"
    subprocess.run(["wasm2wat", source, "-o", wat], check=True)
    text = wat.read_text()
    update = re.search(r"(?ms)^  \(func \(;289;\).*?(?=^  \(func \(;290;\))", text)
    # Function exported as "r" is updateCarModel. Apply the added acceleration
    # after handling controls and immediately before the stock 1 ms physics step.
    step = """      i32.store8 offset=184
      local.get 8
      i32.load offset=24
      i32.load offset=4
      local.tee 7
      f32.const"""
    injection = step.replace("      local.get 8", """      global.get 1
      f32.const 1
      f32.gt
      if
        local.get 14
        local.get 8
        local.get 12
        call $trbosAccelerate
      end
      local.get 8""", 1)
    assert update and update[0].count(step) == 1
    text = text[:update.start()] + update[0].replace(step, injection) + text[update.end():]
    helper = r"""
  ;; Add horizontal acceleration to the physical chassis before its normal
  ;; collision step. The wheels must be on the track and the car must be upright.
  (func $trbosAccelerate (param $chassis i32) (param $car i32) (param $wheels i32)
    (local $x f32) (local $y f32) (local $z f32) (local $w f32)
    (local $forwardX f32) (local $forwardZ f32) (local $length f32)
    (local $velocityX f32) (local $velocityZ f32) (local $speed f32) (local $delta f32)
    (if (i32.eq (i32.load offset=168 (local.get $car)) (i32.const -1))
      (then
        (if (i32.or
              (i32.or (i32.load8_u offset=84 (local.get $wheels)) (i32.load8_u offset=368 (local.get $wheels)))
              (i32.or (i32.load8_u offset=652 (local.get $wheels)) (i32.load8_u offset=936 (local.get $wheels))))
          (then
            (local.set $x (f32.load offset=140 (local.get $car)))
            (local.set $y (f32.load offset=144 (local.get $car)))
            (local.set $z (f32.load offset=148 (local.get $car)))
            (local.set $w (f32.load offset=152 (local.get $car)))
            ;; Local up vector's Y component. Skip rolled or inverted cars.
            (if (f32.lt (f32.sub (f32.const 1)
                  (f32.mul (f32.const 2) (f32.add (f32.mul (local.get $x) (local.get $x)) (f32.mul (local.get $z) (local.get $z)))))
                  (f32.const 0.5))
              (then (return)))
            (local.set $forwardX (f32.mul (f32.const 2)
              (f32.add (f32.mul (local.get $x) (local.get $z)) (f32.mul (local.get $w) (local.get $y)))))
            (local.set $forwardZ (f32.sub
              (f32.const 1)
              (f32.mul (f32.const 2) (f32.add (f32.mul (local.get $x) (local.get $x)) (f32.mul (local.get $y) (local.get $y))))))
            (local.set $length (f32.sqrt (f32.add
              (f32.mul (local.get $forwardX) (local.get $forwardX)) (f32.mul (local.get $forwardZ) (local.get $forwardZ)))))
            (if (f32.lt (local.get $length) (f32.const 0.5)) (then (return)))
            (local.set $forwardX (f32.div (local.get $forwardX) (local.get $length)))
            (local.set $forwardZ (f32.div (local.get $forwardZ) (local.get $length)))
            (local.set $velocityX (f32.load offset=312 (local.get $chassis)))
            (local.set $velocityZ (f32.load offset=320 (local.get $chassis)))
            (local.set $speed (f32.add
              (f32.mul (local.get $velocityX) (local.get $forwardX))
              (f32.mul (local.get $velocityZ) (local.get $forwardZ))))
            ;; Add 10 m/s² per unit of boost above 1× and cap added forward speed.
            (local.set $delta (f32.min
              (f32.mul (f32.sub (global.get 1) (f32.const 1)) (f32.const 0.01))
              (f32.max (f32.const 0) (f32.sub (f32.const 100) (local.get $speed)))))
            (f32.store offset=312 (local.get $chassis)
              (f32.add (local.get $velocityX) (f32.mul (local.get $forwardX) (local.get $delta))))
            (f32.store offset=320 (local.get $chassis)
              (f32.add (local.get $velocityZ) (f32.mul (local.get $forwardZ) (local.get $delta)))))))))
"""
    table = text.index("  (table (;0;)")
    text = text[:table] + helper + text[table:]
    first_export = text.index('  (export "j"')
    text = text[:first_export] + '  (global (;1;) (mut f32) (f32.const 1))\n  (export "trbosEnginePower" (global 1))\n' + text[first_export:]
    wat.write_text(text)
    subprocess.run(["wat2wasm", wat, "-o", output], check=True)
