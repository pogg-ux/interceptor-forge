// Plain-language meaning of each Interceptor rule, written for the
// maintenance tech who opens the work order. Keyed by fault family.
export const FAULTS = {
  F1: {
    title: 'Motion getting slower',
    meaning: 'A motion now takes longer than it did when the machine was taught. The PLC will not alarm until its own timeout (often several seconds), so this is an early warning.',
    check: ['Valve for this motion (sticking spool, dirty pilot)', 'Air or hydraulic pressure at the valve', 'Cylinder seals and guides for drag', 'Limit switch position or target'],
    contractor: 'hydraulics'
  },
  F2: {
    title: 'Relay or contactor contact not following its coil',
    meaning: 'A coil and its own contact disagree. Coil OFF with the contact still ON is a welded contact: the load keeps running after a stop. Coil ON with the contact OFF is a burnt or open contact.',
    check: ['Replace the contactor/relay named in the alert', 'Lock out before working: a welded contact means the load may still be live', 'Check why it welded: overload, short cycling, undersized contactor'],
    contractor: 'electrical'
  },
  F3: {
    title: 'Safety channels disagree',
    meaning: 'The two channels of a dual-channel safety device changed at different times. The safety relay still tripped on the good channel, so the machine looks normal, but one channel is no longer protecting anyone.',
    check: ['Safety switch on the lagging channel (contacts, actuator alignment)', 'Wiring of the lagging channel to the safety relay', 'Do not bypass: replace the switch'],
    contractor: 'safety'
  },
  F4: {
    title: 'Safety relay slow to open',
    meaning: 'After a safety trip, the safety relay contacts took much longer to open than at Teach. Stopping time is part of the safety calculation.',
    check: ['Safety relay (K1/K2) condition and age', 'Contact welding or sticking', 'Re-verify stopping time before returning to production'],
    contractor: 'safety'
  },
  F5: {
    title: 'Hydraulic pump wear',
    meaning: 'The pump is working harder for less: pressure builds slower or peaks lower, current or vibration is up compared with Teach.',
    check: ['Pump condition (case drain flow, noise)', 'Suction strainer and oil level', 'Relief valve setting', 'Motor coupling alignment'],
    contractor: 'hydraulics'
  },
  F6: {
    title: 'Encoder count per index is off',
    meaning: 'The index moves a different number of encoder counts than at Teach, while the position sensor still makes. Parts may be landing off-station.',
    check: ['Encoder coupling (slipping)', 'Encoder cable and shield', 'Index drive and brake'],
    contractor: 'electrical'
  },
  F7: {
    title: 'Heater needs more power to hold temperature',
    meaning: 'The heater duty needed to hold setpoint has climbed compared with Teach, a sign of a weak or failing element.',
    check: ['Heater element resistance', 'Heater relay/SSR output', 'Insulation and thermocouple'],
    contractor: 'electrical'
  },
  F8: {
    title: 'Broken chain: output on, no motion',
    meaning: 'The PLC turned the output on, but the result that always follows never happened. The fault is after the output: check the device, not the PLC program.',
    check: ['Solenoid coil (resistance, connector)', 'Valve and air/oil supply to it', 'Cylinder and its sensor', 'Output wiring from the PLC card to the coil'],
    contractor: 'electrical'
  },
  F10: {
    title: 'Valve coil current low',
    meaning: 'The proportional valve coil draws less current than at Teach: high-resistance coil, bad connector, or amplifier problem.',
    check: ['Coil resistance and connector', 'Amplifier output and settings'],
    contractor: 'electrical'
  },
  F16: {
    title: 'More oil per stroke (seal bypass)',
    meaning: 'Each press stroke uses more oil than at Teach for the same motion: internal leakage past a cylinder seal.',
    check: ['Cylinder piston seals', 'Valve internal leakage'],
    contractor: 'hydraulics'
  },
  F18: {
    title: 'Hydraulic filter clogging',
    meaning: 'Pressure drop across the filter is rising compared with Teach.',
    check: ['Replace the filter element', 'Check oil cleanliness'],
    contractor: 'hydraulics'
  }
};

export function familyOf(code) {
  const m = /^(F\d+)/.exec(code || '');
  return m ? m[1] : 'OTHER';
}

export function faultInfo(code) {
  return FAULTS[familyOf(code)] || {
    title: code || 'Interceptor alert',
    meaning: 'The Interceptor saw the machine depart from its taught baseline.',
    check: [],
    contractor: null
  };
}
