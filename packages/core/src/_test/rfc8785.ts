// JSON Canonicalization Scheme test data.
//
// `JCS_CASES` is the `testdata` set from https://github.com/cyberphone/json-canonicalization,
// Copyright 2018 Anders Rundgren, licensed under the Apache License 2.0
// (https://www.apache.org/licenses/LICENSE-2.0). Inputs are the original JSON text; expected
// outputs are written with escapes so invisible characters stay visible.
//
// `NUMBER_SAMPLES` is Table 1 of RFC 8785, Appendix B: IEEE 754 bits and their JSON text.
// `null` means the value is not allowed in JSON and must be rejected.

const BACKSLASH = '\\';

// Builds a JSON `\uXXXX` escape, so the escape itself stays in the JSON text.
function jsonEscape(hex: string): string {
  return `${BACKSLASH}u${hex}`;
}

export interface JcsCase {
  name: string;
  input: string;
  expected: string;
}

export const JCS_CASES: JcsCase[] = [
  {
    name: 'arrays',
    input: '[56, {"d": true, "10": null, "1": [ ]}]',
    expected: '[56,{"1":[],"10":null,"d":true}]',
  },
  {
    name: 'french',
    input:
      '{"peach": "This sorting order", "péché": "is wrong according to French", ' +
      '"pêche": "but canonicalization MUST", "sin": "ignore locale"}',
    expected:
      '{"peach":"This sorting order","péché":"is wrong according to French",' +
      '"pêche":"but canonicalization MUST","sin":"ignore locale"}',
  },
  {
    name: 'structures',
    input:
      '{"1": {"f": {"f": "hi","F": 5} ,"\\n": 56.0}, "10": { }, "": "empty", "a": { }, ' +
      '"111": [ {"e": "yes","E": "no" } ], "A": { }}',
    expected:
      '{"":"empty","1":{"\\n":56,"f":{"F":5,"f":"hi"}},"10":{},"111":[{"E":"no","e":"yes"}],' +
      '"A":{},"a":{}}',
  },
  {
    name: 'unicode',
    input: '{"Unnormalized Unicode":"A\\u030a"}',
    expected: '{"Unnormalized Unicode":"Å"}',
  },
  {
    name: 'values',
    input:
      '{"numbers": [333333333.33333329, 1E30, 4.50, 2e-3, 0.000000000000000000000000001], ' +
      `"string": "${jsonEscape('20ac')}$${jsonEscape('000F')}${jsonEscape('000a')}A'` +
      `${jsonEscape('0042')}${jsonEscape('0022')}${jsonEscape('005c')}${BACKSLASH.repeat(3)}"` +
      `${BACKSLASH}/", "literals": [null, true, false]}`,
    expected:
      '{"literals":[null,true,false],"numbers":[333333333.3333333,1e+30,4.5,0.002,1e-27],' +
      String.raw`"string":"` +
      '€' +
      String.raw`$\u000f\nA'B\"\\\\\"/"}`,
  },
  {
    name: 'weird',
    input:
      String.raw`{"€": "Euro Sign", "\r": "Carriage Return", "\u000a": "Newline", ` +
      String.raw`"1": "One", "\u0080": "Control\u007f", "😂": "Smiley", ` +
      String.raw`"ö": "Latin Small Letter O With Diaeresis", ` +
      String.raw`"דּ": "Hebrew Letter Dalet With Dagesh", "</script>": "Browser Challenge"}`,
    expected:
      '{"\\n":"Newline","\\r":"Carriage Return","1":"One","</script>":"Browser Challenge",' +
      '"\u0080":"Control\u007f","ö":"Latin Small Letter O With Diaeresis",' +
      '"€":"Euro Sign","😂":"Smiley","דּ":"Hebrew Letter Dalet With Dagesh"}',
  },
];

export const NUMBER_SAMPLES: [ieee754: string, json: string | null][] = [
  ['0000000000000000', '0'],
  ['8000000000000000', '0'],
  ['0000000000000001', '5e-324'],
  ['8000000000000001', '-5e-324'],
  ['7fefffffffffffff', '1.7976931348623157e+308'],
  ['ffefffffffffffff', '-1.7976931348623157e+308'],
  ['4340000000000000', '9007199254740992'],
  ['c340000000000000', '-9007199254740992'],
  ['4430000000000000', '295147905179352830000'],
  ['7fffffffffffffff', null],
  ['7ff0000000000000', null],
  ['44b52d02c7e14af5', '9.999999999999997e+22'],
  ['44b52d02c7e14af6', '1e+23'],
  ['44b52d02c7e14af7', '1.0000000000000001e+23'],
  ['444b1ae4d6e2ef4e', '999999999999999700000'],
  ['444b1ae4d6e2ef4f', '999999999999999900000'],
  ['444b1ae4d6e2ef50', '1e+21'],
  ['3eb0c6f7a0b5ed8c', '9.999999999999997e-7'],
  ['3eb0c6f7a0b5ed8d', '0.000001'],
  ['41b3de4355555553', '333333333.3333332'],
  ['41b3de4355555554', '333333333.33333325'],
  ['41b3de4355555555', '333333333.3333333'],
  ['41b3de4355555556', '333333333.3333334'],
  ['41b3de4355555557', '333333333.33333343'],
  ['becbf647612f3696', '-0.0000033333333333333333'],
  ['43143ff3c1cb0959', '1424953923781206.2'],
];
