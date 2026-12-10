import {
  defaultUseBy,
  type StorageLocation,
  type UseByTarget,
} from '@loftys-larder/shared';

// What a form's Use-by field starts with: the default for food going into
// the Fridge, and blank anywhere else or until there's a date to count from.
export function initialUseBy(
  location: StorageLocation | '',
  addedOn: string,
  target: UseByTarget | null,
): string {
  if (
    location !== 'fridge' ||
    target === null ||
    !/^\d{4}-\d{2}-\d{2}$/.test(addedOn)
  ) {
    return '';
  }
  return defaultUseBy(addedOn, target) ?? '';
}
