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
    # Function exported as "r" is updateCarModel. Apply the speed effect
    # after handling controls and immediately before the stock 1 ms physics step.
    step = """      i32.store8 offset=184
      local.get 8
      i32.load offset=24
      i32.load offset=4
      local.tee 7
      f32.const"""
    # The dynamics world stores its Y gravity at offset 252. Add the
    # difference to the car before integration, including in midair. Use f64
    # for the multiplier and bound vertical velocity before giving it to the
    # f32 collision solver so even huge inputs keep the simulation finite.
    injection = step.replace("      local.get 8", """      global.get 1
      f32.const 1
      f32.ne
      global.get 3
      f64.const 1
      f64.gt
      i32.or
      if
        local.get 14
        local.get 8
        local.get 12
        call $trbosAccelerate
      end
      global.get 2
      f64.const 1
      f64.ne
      if
        local.get 14
        local.get 14
        f32.load offset=316
        f64.promote_f32
        local.get 8
        i32.load offset=24
        i32.load offset=4
        f32.load offset=252
        f64.promote_f32
        f64.const 0.001
        f64.mul
        global.get 2
        f64.const 1
        f64.sub
        f64.mul
        f64.add
        f64.const -1000
        f64.max
        f64.const 1000
        f64.min
        f32.demote_f64
        f32.store offset=316
      end
      local.get 8""", 1)
    # Scale the stock drive force below 1×. Leave the brakes unchanged.
    drive_force = "        f32.const 0x1.f4p+11 (;=4000;)\n"
    scaled_force = drive_force + """        global.get 1
        f32.const 1
        f32.min
        f32.mul
"""
    assert update and update[0].count(step) == 1 and update[0].count(drive_force) == 1
    # Below 1×, scale steering lock directly. Above 1×, prioritize faster
    # steering and countersteering with only a modest increase in wheel angle.
    steering_curve = """      f32.const 0x1.8cccccp+0 (;=1.55;)
      call 93
      f32.div
"""
    assert update[0].count(steering_curve) == 1
    steering = steering_curve + """      f64.promote_f32
      global.get 3
      f64.const 1
      f64.min
      call $trbosHandlingAssistance
      f64.const 0.25
      f64.mul
      f64.add
      f64.mul
      f32.demote_f64
"""
    patched = update[0].replace(step, injection).replace(drive_force, scaled_force).replace(steering_curve, steering)
    ramp_start = patched.index(steering)
    ramp_end = patched.index("        f32.store offset=156", ramp_start)
    ramp, count = re.subn(
        r"(?m)^( +)(f32\.const -?0x1\.47ae16p-7 [^\n]+)$",
        r"\1\2\n\1call $trbosSteeringRate\n\1f32.mul",
        patched[ramp_start:ramp_end],
    )
    assert count == 4
    patched = patched[:ramp_start] + ramp + patched[ramp_end:]
    text = text[:update.start()] + patched + text[update.end():]
    helper = r"""
  ;; Smoothly approach full assistance as the chosen multiplier grows.
  (func $trbosHandlingAssistance (result f64)
    (f64.sub (f64.const 1) (f64.div (f64.const 1) (f64.max (f64.const 1) (global.get 3)))))

  ;; Quicken both steering directions and the return to center.
  (func $trbosSteeringRate (result f32)
    (f32.demote_f64 (f64.add (f64.const 1) (f64.mul (f64.const 3.5) (call $trbosHandlingAssistance)))))

  ;; Change horizontal chassis velocity before collision integration.
  ;; Slowdowns scale the ground speed ceiling and leave falling speed alone.
  (func $trbosAccelerate (param $chassis i32) (param $car i32) (param $wheels i32)
    (local $x f32) (local $y f32) (local $z f32) (local $w f32)
    (local $forwardX f32) (local $forwardZ f32) (local $length f32)
    (local $velocityX f32) (local $velocityZ f32) (local $speed f32) (local $delta f32)
    (local $limit f32) (local $scale f32) (local $grip f32) (local $direction f32)
    (local $steer f32) (local $yaw f32) (local $targetYaw f32)
    (if (i32.eq (i32.load offset=168 (local.get $car)) (i32.const -1))
      (then
        (if (i32.or
              (i32.or (i32.load8_u offset=84 (local.get $wheels)) (i32.load8_u offset=368 (local.get $wheels)))
              (i32.or (i32.load8_u offset=652 (local.get $wheels)) (i32.load8_u offset=936 (local.get $wheels))))
          (then
            (local.set $velocityX (f32.load offset=312 (local.get $chassis)))
            (local.set $velocityZ (f32.load offset=320 (local.get $chassis)))
            (if (f32.lt (global.get 1) (f32.const 1))
              (then
                (local.set $speed (f32.sqrt (f32.add
                  (f32.mul (local.get $velocityX) (local.get $velocityX))
                  (f32.mul (local.get $velocityZ) (local.get $velocityZ)))))
                (local.set $limit (f32.mul (f32.const 100) (global.get 1)))
                (if (f32.gt (local.get $speed) (local.get $limit))
                  (then
                    (local.set $scale (f32.div (local.get $limit) (local.get $speed)))
                    (local.set $velocityX (f32.mul (local.get $velocityX) (local.get $scale)))
                    (local.set $velocityZ (f32.mul (local.get $velocityZ) (local.get $scale)))
                    (f32.store offset=312 (local.get $chassis) (local.get $velocityX))
                    (f32.store offset=320 (local.get $chassis) (local.get $velocityZ))))))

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
            (local.set $speed (f32.add
              (f32.mul (local.get $velocityX) (local.get $forwardX))
              (f32.mul (local.get $velocityZ) (local.get $forwardZ))))
            ;; Reduce the component perpendicular to the car when grounded.
            ;; Keep existing forward momentum and vertical velocity.
            ;; Help the car rotate into steering input while both axles are
            ;; grounded. Leave existing rotation alone when the wheel is centered.
            (if (i32.and (f64.gt (global.get 3) (f64.const 1))
                  (i32.and
                    (i32.or (i32.load8_u offset=84 (local.get $wheels)) (i32.load8_u offset=368 (local.get $wheels)))
                    (i32.or (i32.load8_u offset=652 (local.get $wheels)) (i32.load8_u offset=936 (local.get $wheels)))))
              (then
                (local.set $steer (f32.load offset=232 (local.get $wheels)))
                (if (i32.and (f32.gt (f32.abs (local.get $steer)) (f32.const 0.01))
                      (f32.gt (f32.abs (local.get $speed)) (f32.const 2)))
                  (then
                    (local.set $yaw (f32.load offset=332 (local.get $chassis)))
                    (local.set $targetYaw (f32.min (f32.const 2.1) (f32.max (f32.const -2.1)
                      (f32.mul (f32.mul (local.get $speed) (local.get $steer)) (f32.const 0.47)))))
                    (f32.store offset=332 (local.get $chassis)
                      (f32.add (local.get $yaw) (f32.mul (f32.sub (local.get $targetYaw) (local.get $yaw))
                        (f32.demote_f64 (f64.mul (call $trbosHandlingAssistance) (f64.const 0.009))))))))))
            ;; Keep the slide through a turn and gradually damp sideways motion.
            (local.set $grip (f32.demote_f64 (f64.mul
              (call $trbosHandlingAssistance) (f64.const 0.0014))))
            (local.set $velocityX (f32.sub (local.get $velocityX)
              (f32.mul (local.get $grip) (f32.sub (local.get $velocityX) (f32.mul (local.get $forwardX) (local.get $speed))))))
            (local.set $velocityZ (f32.sub (local.get $velocityZ)
              (f32.mul (local.get $grip) (f32.sub (local.get $velocityZ) (f32.mul (local.get $forwardZ) (local.get $speed))))))
            ;; Add thrust in the selected direction only after the car has
            ;; slowed to a stop or is already moving that way.
            (local.set $direction (global.get 4))
            (local.set $speed (f32.mul (local.get $speed) (local.get $direction)))
            (if (f32.ge (local.get $speed) (f32.const -0.25))
              (then
                (local.set $delta (f32.mul (local.get $direction) (f32.min
                  (f32.mul (f32.max (f32.const 0) (f32.sub (global.get 1) (f32.const 1))) (f32.const 0.01))
                  (f32.max (f32.const 0) (f32.sub (f32.const 100) (local.get $speed))))))))
            (f32.store offset=312 (local.get $chassis)
              (f32.add (local.get $velocityX) (f32.mul (local.get $forwardX) (local.get $delta))))
            (f32.store offset=320 (local.get $chassis)
              (f32.add (local.get $velocityZ) (f32.mul (local.get $forwardZ) (local.get $delta)))))))))
"""
    table = text.index("  (table (;0;)")
    text = text[:table] + helper + text[table:]
    first_export = text.index('  (export "j"')
    text = text[:first_export] + '''  (global (;1;) (mut f32) (f32.const 1))
  (global (;2;) (mut f64) (f64.const 1))
  (global (;3;) (mut f64) (f64.const 1))
  (global (;4;) (mut f32) (f32.const 1))
  (export "trbosEnginePower" (global 1))
  (export "trbosGravity" (global 2))
  (export "trbosHandling" (global 3))
  (export "trbosDriveDirection" (global 4))
''' + text[first_export:]
    wat.write_text(text)
    subprocess.run(["wat2wasm", wat, "-o", output], check=True)
