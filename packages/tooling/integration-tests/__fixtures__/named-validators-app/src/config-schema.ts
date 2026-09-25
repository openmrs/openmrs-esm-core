// A schema using built-in validators imported by name from the framework barrel,
// which exports each one on its own as well as through `validators`.
import { Type, oneOf, inRange } from '@openmrs/esm-framework';

const allowedProperties = ['id', 'phoneNumber', 'messageContent'];

export const configSchema = {
  smsLogsColumns: {
    _type: Type.Array,
    _default: ['phoneNumber'],
    _validators: [oneOf(allowedProperties)],
  },
  pageSize: {
    _type: Type.Number,
    _default: 10,
    _validators: [inRange(1, 100)],
  },
};
