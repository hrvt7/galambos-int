import Decimal from 'decimal.js';
import { typeByCode } from '../masterdata';

/** The only place money is computed. Never by the LLM. */
export function valueEur(typeCode: string, qty: number): string {
  return new Decimal(qty).times(typeByCode(typeCode).unitValueEur).toDecimalPlaces(2).toFixed(2);
}

export function sumEur(values: string[]): string {
  return values.reduce((acc, v) => acc.plus(v), new Decimal(0)).toFixed(2);
}
