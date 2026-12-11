export interface GaugeReading {
  label: string;
  value: string;
  unit: string;
  normal: string;
  icon?: 'pressure' | 'temp' | 'voltage' | 'airflow' | 'amperage';
}

export interface FaultScenario {
  id: string;
  title: string;
  complaint: string;
  symptoms: string[];
  readings: GaugeReading[];
  correctFault: string;
  explanation: string;
  distractors: string[];
  difficulty: 'guided' | 'practice' | 'challenge';
}

export const CONDENSER_SCENARIOS: FaultScenario[] = [
  {
    id: 'cond-001',
    title: 'Condenser Fan Motor Failure',
    complaint: "The AC runs but doesn't cool. The outdoor unit sounds different than usual.",
    symptoms: [
      'Outdoor unit is running — compressor is humming',
      'Condenser fan is NOT spinning',
      'The condenser coil temperature alarm is active',
      'High-pressure safety switch has not tripped yet',
    ],
    readings: [
      {
        label: 'Suction Pressure',
        value: '85',
        unit: 'psig',
        normal: '58-80 psig',
        icon: 'pressure',
      },
      {
        label: 'Discharge Pressure',
        value: '475',
        unit: 'psig',
        normal: '200-350 psig',
        icon: 'pressure',
      },
      {
        label: 'Condenser Fan Voltage',
        value: '242',
        unit: 'VAC',
        normal: '220-250 VAC',
        icon: 'voltage',
      },
      {
        label: 'Condenser Fan Amps',
        value: '0.0',
        unit: 'A',
        normal: '1.2-1.8 A',
        icon: 'amperage',
      },
      { label: 'Outdoor Ambient', value: '92', unit: '°F', normal: '85-95 °F', icon: 'temp' },
    ],
    correctFault: 'Condenser fan motor circuit fault',
    explanation:
      'The fan is stationary despite 242 VAC at the motor and zero current. A fan circuit fault fits those observations. Confirming its exact location would require qualified testing.',
    distractors: [
      'Low refrigerant charge causing poor cooling',
      'Dirty condenser coil restricting airflow',
      'Failed compressor — not pumping refrigerant',
      'Bad contactor not sending power to outdoor unit',
    ],
    difficulty: 'guided',
  },
  {
    id: 'cond-002',
    title: 'Restricted Liquid Line',
    complaint: "AC is blowing air but it's barely cool. Electric bill has been high.",
    symptoms: [
      'Outdoor unit running normally — fan and compressor both operating',
      'Supply air temperature is 68°F',
      'The service log shows a sharp temperature drop across the filter-drier and frost downstream',
      'Suction line has light frost near the evaporator',
    ],
    readings: [
      {
        label: 'Suction Pressure',
        value: '48',
        unit: 'psig',
        normal: '58-80 psig',
        icon: 'pressure',
      },
      {
        label: 'Discharge Pressure',
        value: '190',
        unit: 'psig',
        normal: '200-350 psig',
        icon: 'pressure',
      },
      { label: 'Superheat', value: '28', unit: '°F', normal: '8-14 °F', icon: 'temp' },
      { label: 'Subcooling', value: '3', unit: '°F', normal: '8-14 °F', icon: 'temp' },
      { label: 'Liquid Line Temp', value: '52', unit: '°F', normal: '90-110 °F', icon: 'temp' },
    ],
    correctFault: 'Liquid line restriction',
    explanation:
      'The case includes a localized temperature drop across the restriction and frost downstream. High superheat alone cannot distinguish a restriction from low charge.',
    distractors: [
      'Low refrigerant charge',
      'Failed compressor valve — not building pressure',
      'Dirty evaporator coil reducing heat absorption',
      'Oversized system short-cycling',
    ],
    difficulty: 'practice',
  },
  {
    id: 'cond-003',
    title: 'Overcharged System',
    complaint: 'AC cools okay but the compressor keeps shutting off on the high-pressure switch.',
    symptoms: [
      'Compressor cycles on, runs 5-8 minutes, then shuts off',
      'Condenser fan runs continuously',
      'Liquid line temperature is elevated',
      'System restarts after a few minutes, then trips again',
    ],
    readings: [
      {
        label: 'Suction Pressure',
        value: '88',
        unit: 'psig',
        normal: '58-80 psig',
        icon: 'pressure',
      },
      {
        label: 'Discharge Pressure',
        value: '425',
        unit: 'psig',
        normal: '200-350 psig',
        icon: 'pressure',
      },
      { label: 'Superheat', value: '4', unit: '°F', normal: '8-14 °F', icon: 'temp' },
      { label: 'Subcooling', value: '22', unit: '°F', normal: '8-14 °F', icon: 'temp' },
      { label: 'Compressor Amps', value: '18.5', unit: 'A', normal: '12-15 A', icon: 'amperage' },
    ],
    correctFault: 'Excess refrigerant charge',
    explanation:
      'The case pairs high subcooling with low superheat and high discharge pressure. That combination supports the modeled overcharge. Check equipment-specific targets before drawing a real conclusion.',
    distractors: [
      'Condenser fan motor running too slowly',
      'Non-condensables (air) in the system',
      'Failed high-pressure switch',
      'Dirty condenser coil blocking airflow',
    ],
    difficulty: 'challenge',
  },
  {
    id: 'cond-004',
    title: 'Low Refrigerant Charge',
    complaint: "House won't cool below 78°F even though the AC runs all day.",
    symptoms: [
      'System runs continuously — never satisfies the thermostat',
      'Suction line is sweating heavily near the air handler',
      'Supply air is 62°F',
      'No visible ice on the evaporator coil',
    ],
    readings: [
      {
        label: 'Suction Pressure',
        value: '55',
        unit: 'psig',
        normal: '58-80 psig',
        icon: 'pressure',
      },
      {
        label: 'Discharge Pressure',
        value: '195',
        unit: 'psig',
        normal: '200-350 psig',
        icon: 'pressure',
      },
      { label: 'Superheat', value: '22', unit: '°F', normal: '8-14 °F', icon: 'temp' },
      { label: 'Subcooling', value: '4', unit: '°F', normal: '8-14 °F', icon: 'temp' },
      { label: 'Compressor Amps', value: '10.2', unit: 'A', normal: '12-15 A', icon: 'amperage' },
    ],
    correctFault: 'Low refrigerant charge',
    explanation:
      'High superheat and low subcooling together support low charge in this model. They do not identify a leak location or establish a cause.',
    distractors: [
      'Dirty air filter restricting airflow across evaporator',
      'Oversized system short-cycling and not dehumidifying',
      'Failed TXV stuck partially closed',
      'Condenser coil dirty — not rejecting heat properly',
    ],
    difficulty: 'guided',
  },
  {
    id: 'cond-005',
    title: 'Dirty Condenser Coil',
    complaint: 'AC worked fine last summer. This year it trips the breaker on hot days.',
    symptoms: [
      'System runs fine in the morning, trips breaker in afternoon heat',
      'Condenser coil is visibly clogged with cottonwood and debris',
      'Condenser fan is spinning at normal speed',
      'The compressor temperature alarm is active',
    ],
    readings: [
      {
        label: 'Suction Pressure',
        value: '78',
        unit: 'psig',
        normal: '58-80 psig',
        icon: 'pressure',
      },
      {
        label: 'Discharge Pressure',
        value: '395',
        unit: 'psig',
        normal: '200-350 psig',
        icon: 'pressure',
      },
      { label: 'Superheat', value: '12', unit: '°F', normal: '8-14 °F', icon: 'temp' },
      { label: 'Subcooling', value: '18', unit: '°F', normal: '8-14 °F', icon: 'temp' },
      { label: 'Compressor Amps', value: '17.8', unit: 'A', normal: '12-15 A', icon: 'amperage' },
    ],
    correctFault: 'Outdoor coil airflow restriction',
    explanation:
      'Debris visibly obstructs airflow while the fan turns. The elevated discharge pressure and compressor current fit poor heat rejection.',
    distractors: [
      'Overcharged system',
      'Non-condensables in the system from improper charging',
      'Failed condenser fan capacitor causing slow fan speed',
      'Refrigerant migration during off cycle',
    ],
    difficulty: 'guided',
  },
  {
    id: 'cond-006',
    title: 'Failed Run Capacitor',
    complaint:
      'Outdoor unit hums loudly but does not start.',
    symptoms: [
      'Compressor hums but does not start — draws locked rotor amps',
      'The condenser fan remains stationary',
      'System trips the breaker after 30-60 seconds',
      'Capacitor is bulged on top',
    ],
    readings: [
      {
        label: 'Capacitor Measured',
        value: '3.2',
        unit: 'µF',
        normal: '45 µF ±6%',
        icon: 'voltage',
      },
      { label: 'Compressor Amps', value: '28.5', unit: 'A', normal: '12-15 A', icon: 'amperage' },
      { label: 'Fan Motor Amps', value: '0.0', unit: 'A', normal: '1.2-1.8 A', icon: 'amperage' },
      {
        label: 'Supply Voltage',
        value: '243',
        unit: 'VAC',
        normal: '220-250 VAC',
        icon: 'voltage',
      },
      {
        label: 'Suction Pressure',
        value: '—',
        unit: 'psig',
        normal: '58-80 psig',
        icon: 'pressure',
      },
    ],
    correctFault: 'Failed run capacitor',
    explanation:
      'The reported 3.2 µF is far below the stated 45 µF rating. The bulging and start failure support the capacitor hypothesis. A reading marked unavailable is missing evidence.',
    distractors: [
      'Failed contactor — not sending power to the unit',
      'Compressor winding failure',
      'Low incoming supply voltage',
      'Refrigerant migration locking the compressor',
    ],
    difficulty: 'guided',
  },
  {
    id: 'cond-007',
    title: 'Non-Condensables in System',
    complaint: 'System was just recharged by another tech. Now it trips the high-pressure switch.',
    symptoms: [
      'Service report confirms the specified charge by weight and identifies air in the refrigerant sample',
      'High-pressure switch trips within 10 minutes of startup',
      'Condenser fan and coil are clean — no airflow restriction',
      'Discharge pressure is high even at mild outdoor temperatures',
    ],
    readings: [
      {
        label: 'Suction Pressure',
        value: '72',
        unit: 'psig',
        normal: '58-80 psig',
        icon: 'pressure',
      },
      {
        label: 'Discharge Pressure',
        value: '440',
        unit: 'psig',
        normal: '200-350 psig',
        icon: 'pressure',
      },
      { label: 'Superheat', value: '10', unit: '°F', normal: '8-14 °F', icon: 'temp' },
      { label: 'Subcooling', value: '14', unit: '°F', normal: '8-14 °F', icon: 'temp' },
      { label: 'Outdoor Ambient', value: '78', unit: '°F', normal: '—', icon: 'temp' },
    ],
    correctFault: 'Non-condensable gas in the system',
    explanation:
      'The simulated service record shows that the correct refrigerant mass was documented but residual air was detected. High discharge pressure alone would not distinguish air from several other causes.',
    distractors: [
      'Overcharged system',
      'Dirty condenser coil blocking airflow',
      'Failed high-pressure switch',
      'Compressor valve failure causing high discharge',
    ],
    difficulty: 'practice',
  },
  {
    id: 'cond-008',
    title: 'Compressor Valve Failure',
    complaint: 'AC runs all day but barely cools. Compressor is very hot.',
    symptoms: [
      'System runs continuously — never satisfies',
      'Suction line is warm, not cold',
      'Compressor body is extremely hot',
      'Both pressures are equalizing quickly when system shuts off',
    ],
    readings: [
      {
        label: 'Suction Pressure',
        value: '115',
        unit: 'psig',
        normal: '58-80 psig',
        icon: 'pressure',
      },
      {
        label: 'Discharge Pressure',
        value: '165',
        unit: 'psig',
        normal: '200-350 psig',
        icon: 'pressure',
      },
      { label: 'Superheat', value: '38', unit: '°F', normal: '8-14 °F', icon: 'temp' },
      { label: 'Subcooling', value: '2', unit: '°F', normal: '8-14 °F', icon: 'temp' },
      { label: 'Compressor Amps', value: '8.1', unit: 'A', normal: '12-15 A', icon: 'amperage' },
    ],
    correctFault: 'Poor compressor pumping performance',
    explanation:
      'The reduced pressure difference and low compressor current support weak pumping. The specific internal fault needs further verification.',
    distractors: [
      'Low refrigerant charge',
      'Liquid line restriction causing flash gas',
      'Failed TXV stuck open — flooding the compressor',
      'Dirty evaporator coil reducing heat absorption',
    ],
    difficulty: 'challenge',
  },
  {
    id: 'cond-009',
    title: 'Frozen Evaporator Coil',
    complaint:
      "AC was working, then stopped blowing cold air. Now there's water dripping from the air handler.",
    symptoms: [
      'Evaporator coil is completely frozen — solid block of ice',
      'Little to no airflow from supply vents',
      'System has been running for hours with no cooling',
      'Air filter is extremely dirty and clogged',
    ],
    readings: [
      {
        label: 'Suction Pressure',
        value: '28',
        unit: 'psig',
        normal: '58-80 psig',
        icon: 'pressure',
      },
      {
        label: 'Discharge Pressure',
        value: '155',
        unit: 'psig',
        normal: '200-350 psig',
        icon: 'pressure',
      },
      { label: 'Superheat', value: '2', unit: '°F', normal: '8-14 °F', icon: 'temp' },
      { label: 'Return Air Temp', value: '58', unit: '°F', normal: '70-80 °F', icon: 'temp' },
      { label: 'Supply Air Temp', value: '55', unit: '°F', normal: '55-60 °F', icon: 'temp' },
    ],
    correctFault: 'Frozen indoor coil associated with restricted airflow',
    explanation:
      'The ice, clogged filter and weak airflow point to an airside problem. The small return-to-supply temperature difference fits poor cooling. Other causes could also contribute.',
    distractors: [
      'Low refrigerant charge causing the coil to freeze',
      'Failed blower motor — no airflow',
      'TXV stuck open — flooding the evaporator',
      'Refrigerant overcharge causing liquid floodback',
    ],
    difficulty: 'practice',
  },
  {
    id: 'cond-010',
    title: 'Contactor Failure — Pitted Contacts',
    complaint: 'Thermostat calls for cooling but the outdoor unit never comes on.',
    symptoms: [
      'Indoor air handler blower runs normally',
      'Thermostat is calling — Y terminal has 24V',
      'Outdoor unit is completely silent — no compressor, no fan',
      'Contactor coil is energized (humming) but contacts are not closing',
    ],
    readings: [
      {
        label: 'Thermostat Y Signal',
        value: '24',
        unit: 'VAC',
        normal: '24-28 VAC',
        icon: 'voltage',
      },
      {
        label: 'Contactor Coil Voltage',
        value: '24',
        unit: 'VAC',
        normal: '24-28 VAC',
        icon: 'voltage',
      },
      {
        label: 'Line Side Voltage',
        value: '243',
        unit: 'VAC',
        normal: '220-250 VAC',
        icon: 'voltage',
      },
      {
        label: 'Load Side Voltage',
        value: '0',
        unit: 'VAC',
        normal: '220-250 VAC',
        icon: 'voltage',
      },
      {
        label: 'Contactor Coil Amps',
        value: '0.4',
        unit: 'A',
        normal: '0.3-0.5 A',
        icon: 'amperage',
      },
    ],
    correctFault: 'Contactor failing to transfer power',
    explanation:
      'The case shows a coil signal and line voltage but no load-side voltage. This supports a contactor fault. The observations do not establish the exact condition of the contacts.',
    distractors: [
      'Failed thermostat — not sending the Y signal',
      'Tripped breaker — no power to the outdoor unit',
      'Failed compressor — contactor is fine',
      'Low transformer voltage',
    ],
    difficulty: 'guided',
  },
];
