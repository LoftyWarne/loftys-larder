import { STORAGE_LOCATIONS } from '@loftys-larder/shared';
import type { UseFormRegisterReturn } from 'react-hook-form';

import { LOCATION_LABELS } from '@/components/storage/location-tabs.tsx';
import { SELECT_CLASS } from '@/components/storage/select-class.ts';
import { DateInput } from '@/components/ui/date-input.tsx';
import { Input } from '@/components/ui/input.tsx';

interface Field {
  registration: UseFormRegisterReturn;
  error?: string | undefined;
}

// How much went into storage, where and when. The Use-by shows only for the
// Fridge.
export function StockDetailsFields({
  fieldId,
  location,
  unitLabel,
  today,
  disabled,
  blankLocation = false,
  focusAmount = false,
  quantity,
  where,
  addedOn,
  useBy,
}: {
  fieldId: string;
  // The location chosen so far, or '' when it starts blank.
  location: string;
  unitLabel: string;
  today: string;
  disabled: boolean;
  // Offers "Choose…" until a location is picked.
  blankLocation?: boolean;
  focusAmount?: boolean;
  quantity: Field;
  where: Field;
  addedOn: Field;
  useBy: Field;
}): React.ReactElement {
  return (
    <>
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-1">
          <label
            htmlFor={`${fieldId}-quantity`}
            className="text-sm font-medium"
          >
            Amount
          </label>
          <div className="flex items-center gap-2">
            <Input
              id={`${fieldId}-quantity`}
              className="min-w-0"
              inputMode="decimal"
              autoFocus={focusAmount}
              autoComplete="off"
              disabled={disabled}
              aria-invalid={quantity.error ? true : undefined}
              aria-describedby={`${fieldId}-unit`}
              {...quantity.registration}
            />
            <span
              id={`${fieldId}-unit`}
              className="min-w-[3ch] shrink-0 text-sm text-muted-foreground"
            >
              {unitLabel}
            </span>
          </div>
          {quantity.error && (
            <p role="alert" className="text-sm text-destructive">
              {quantity.error}
            </p>
          )}
        </div>

        <StockLocationField
          fieldId={fieldId}
          disabled={disabled}
          blankLocation={blankLocation}
          where={where}
        />
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-1">
          <label htmlFor={`${fieldId}-added`} className="text-sm font-medium">
            {location === 'freezer' ? 'Frozen on' : 'Added on'}
          </label>
          <DateInput
            id={`${fieldId}-added`}
            max={today}
            disabled={disabled}
            aria-invalid={addedOn.error ? true : undefined}
            {...addedOn.registration}
          />
        </div>

        {location === 'fridge' && (
          <div className="space-y-1">
            <label
              htmlFor={`${fieldId}-use-by`}
              className="text-sm font-medium"
            >
              Use by
            </label>
            <DateInput
              id={`${fieldId}-use-by`}
              disabled={disabled}
              {...useBy.registration}
            />
          </div>
        )}
      </div>
    </>
  );
}

export function StockLocationField({
  fieldId,
  disabled,
  blankLocation = false,
  where,
}: {
  fieldId: string;
  disabled: boolean;
  blankLocation?: boolean;
  where: Field;
}): React.ReactElement {
  return (
    <div className="space-y-1">
      <label htmlFor={`${fieldId}-location`} className="text-sm font-medium">
        Where
      </label>
      <select
        id={`${fieldId}-location`}
        disabled={disabled}
        aria-invalid={where.error ? true : undefined}
        className={SELECT_CLASS}
        {...where.registration}
      >
        {blankLocation && (
          <option value="" disabled>
            Choose…
          </option>
        )}
        {STORAGE_LOCATIONS.map((value) => (
          <option key={value} value={value}>
            {LOCATION_LABELS[value]}
          </option>
        ))}
      </select>
      {where.error && (
        <p role="alert" className="text-sm text-destructive">
          {where.error}
        </p>
      )}
    </div>
  );
}
