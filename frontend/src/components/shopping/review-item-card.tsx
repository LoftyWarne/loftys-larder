import {
  reviewItemFormSchema,
  type ReviewItemForm,
  type StapleState,
  type StorageLocation,
  type UseByTarget,
} from '@loftys-larder/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useId, useState } from 'react';
import { useForm } from 'react-hook-form';

import { LOCATION_LABELS } from '@/components/storage/location-tabs.tsx';
import { StapleStateToggle } from '@/components/storage/staple-state-toggle.tsx';
import {
  StockDetailsFields,
  StockLocationField,
} from '@/components/storage/stock-details-fields.tsx';
import { Button } from '@/components/ui/button.tsx';
import { useOfflineQueueSyncState } from '@/hooks/use-offline-queue-sync.ts';
import type { StapleMarking } from '@/hooks/use-staple-marking.ts';
import { getDomainErrorCode } from '@/lib/domain-error.ts';
import { trpc } from '@/lib/trpc.ts';
import { initialUseBy } from '@/lib/initial-use-by.ts';

export interface ReviewIngredient {
  id: number;
  name: string;
  unitName: string;
  averageShelfLifeDays: number | null;
  stapleLocation: StorageLocation | null;
}

type Kind = 'amount' | 'staple';

// One item of a Storage Review (DEC-118): an amount bought and where it went,
// or a Staple's state. Confirming saves it there and then.
export function ReviewItemCard({
  planId,
  ingredient,
  source,
  heldIn,
  today,
  online,
  isUnsent,
  marking,
  onReviewed,
  onDismiss,
}: {
  planId: number;
  ingredient: ReviewIngredient;
  source: 'marked' | 'extra';
  // Where the ingredient is held already.
  heldIn: readonly StorageLocation[];
  today: string;
  online: boolean;
  // Its tick or mark hasn't reached the server, which would refuse the review.
  isUnsent: boolean;
  marking: StapleMarking;
  // Confirmed, or found to have been reviewed already.
  onReviewed: (message: string) => Promise<void>;
  // Skips a marked item, or drops an extra.
  onDismiss: () => Promise<void>;
}): React.ReactElement {
  const fieldId = useId();
  const alreadyReviewed = `${ingredient.name} has already been reviewed.`;
  const { name, stapleLocation } = ingredient;
  const sync = useOfflineQueueSyncState();
  const confirmMutation = trpc.shopping.confirmReviewItem.useMutation();
  // Something that's already a Staple only needs its state.
  const [chosenKind, setKind] = useState<Kind>('amount');
  const kind = stapleLocation === null ? chosenKind : 'staple';
  const [state, setState] = useState<StapleState>('in_stock');
  const [useByTouched, setUseByTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const useByTarget: UseByTarget = {
    kind: 'ingredient',
    averageShelfLifeDays: ingredient.averageShelfLifeDays,
  };
  const onlyPlace = heldIn.length === 1 ? (heldIn[0] ?? '') : '';
  const form = useForm<ReviewItemForm>({
    resolver: zodResolver(reviewItemFormSchema),
    defaultValues: {
      location: onlyPlace,
      quantity: '',
      addedOn: today,
      useBy: initialUseBy(onlyPlace, today, useByTarget),
    },
  });
  const location = form.watch('location');
  const { errors } = form.formState;
  const disabled = busy || marking.isPending || !online;

  function refreshUseBy(next: {
    location?: StorageLocation;
    addedOn?: string;
  }): void {
    if (useByTouched) return;
    form.setValue(
      'useBy',
      initialUseBy(
        next.location ?? form.getValues('location'),
        next.addedOn ?? form.getValues('addedOn'),
        useByTarget,
      ),
    );
  }

  async function run(action: () => Promise<void>): Promise<void> {
    setError(null);
    setBusy(true);
    try {
      await action();
    } catch (caught) {
      const code = getDomainErrorCode(caught);
      if (code === 'SHOPPING_ALREADY_REVIEWED') {
        await onReviewed(alreadyReviewed);
        return;
      }
      setError(
        code === 'STOCK_ADDED_ON_FUTURE'
          ? 'The date added can’t be after today.'
          : code === 'STOCK_INGREDIENT_IS_STAPLE'
            ? `${name} is now a Staple. Reload to set its state.`
            : code === 'STOCK_TARGET_NOT_FOUND'
              ? 'That ingredient is no longer available.'
              : 'Couldn’t save that. Try again.',
      );
    } finally {
      setBusy(false);
    }
  }

  const confirmAmount = form.handleSubmit(async (values) => {
    const where = values.location;
    if (where === '') return;
    await run(async () => {
      await confirmMutation.mutateAsync({
        planId,
        ingredientId: ingredient.id,
        source,
        outcome: {
          kind: 'amount',
          location: where,
          quantity: values.quantity,
          addedOn: values.addedOn,
          ...(where === 'fridge' && {
            useBy: values.useBy === '' ? null : values.useBy,
          }),
        },
      });
      await onReviewed(`Added ${name} to the ${LOCATION_LABELS[where]}.`);
    });
  });

  async function confirmStaple(): Promise<void> {
    if (stapleLocation === null && !(await form.trigger('location'))) return;
    const where = stapleLocation ?? form.getValues('location');
    if (where === '') return;
    // Someone may have confirmed it while the warning was open, and the cook
    // can't act on that there.
    let message = `Saved ${name} as a Staple.`;
    const confirm = async (deleteStock: boolean): Promise<void> => {
      const dropped =
        state === 'in_stock' ? [] : await sync.dropTicks(ingredient.id);
      try {
        await confirmMutation.mutateAsync({
          planId,
          ingredientId: ingredient.id,
          source,
          outcome: {
            kind: 'staple',
            location: where,
            state,
            ...(deleteStock && { deleteStock }),
          },
        });
      } catch (caught) {
        await sync.restoreTicks(dropped, caught);
        if (getDomainErrorCode(caught) !== 'SHOPPING_ALREADY_REVIEWED') {
          throw caught;
        }
        message = alreadyReviewed;
      }
    };
    await run(() =>
      marking.saveWith(confirm, name, () => {
        void onReviewed(message);
      }),
    );
  }

  const where = {
    registration: form.register('location', {
      onChange: (event: React.ChangeEvent<HTMLSelectElement>) => {
        refreshUseBy({ location: event.target.value as StorageLocation });
      },
    }),
    error: errors.location?.message,
  };

  return (
    <form
      data-review-item
      aria-labelledby={`${fieldId}-name`}
      className="space-y-4 rounded-md border bg-card p-4"
      noValidate
      onSubmit={(event) => {
        if (kind === 'amount') {
          void confirmAmount(event);
          return;
        }
        event.preventDefault();
        void confirmStaple();
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={`${fieldId}-name`} className="text-base font-semibold">
          {name}
        </h2>
        {stapleLocation === null ? (
          <div
            role="radiogroup"
            aria-label={`How to track ${name}`}
            className="flex gap-2"
          >
            {(['amount', 'staple'] as const).map((value) => (
              <Button
                key={value}
                type="button"
                role="radio"
                aria-checked={kind === value}
                variant={kind === value ? 'default' : 'outline'}
                size="sm"
                disabled={disabled}
                onClick={() => {
                  setKind(value);
                }}
              >
                {value === 'amount' ? 'Amount' : 'Staple'}
              </Button>
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            Staple in the {LOCATION_LABELS[stapleLocation]}
          </p>
        )}
      </div>

      {kind === 'amount' ? (
        <StockDetailsFields
          fieldId={fieldId}
          location={location}
          unitLabel={ingredient.unitName}
          today={today}
          disabled={disabled}
          blankLocation
          // A picked extra is what the cook is working on now.
          focusAmount={source === 'extra'}
          quantity={{
            registration: form.register('quantity'),
            error: errors.quantity?.message,
          }}
          where={where}
          addedOn={{
            registration: form.register('addedOn', {
              onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
                refreshUseBy({ addedOn: event.target.value });
              },
            }),
            error: errors.addedOn?.message,
          }}
          useBy={{
            registration: form.register('useBy', {
              onChange: () => {
                setUseByTouched(true);
              },
            }),
          }}
        />
      ) : (
        <div className="space-y-4">
          {stapleLocation === null && (
            <>
              <p className="text-sm text-muted-foreground">
                A Staple is something you always keep, tracked by whether you
                have it.
              </p>
              <StockLocationField
                fieldId={fieldId}
                disabled={disabled}
                blankLocation
                where={where}
              />
            </>
          )}
          <StapleStateToggle
            name={name}
            state={state}
            disabled={disabled}
            onChange={setState}
          />
        </div>
      )}

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      {isUnsent && online && (
        <p role="status" className="text-sm text-muted-foreground">
          Waiting for this item’s tick to sync…
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={disabled || (isUnsent && source === 'marked')}
          aria-label={source === 'marked' ? `Skip ${name}` : `Remove ${name}`}
          onClick={() => {
            void run(onDismiss);
          }}
        >
          {source === 'marked' ? 'Skip' : 'Remove'}
        </Button>
        <Button
          type="submit"
          disabled={disabled || isUnsent}
          aria-label={`Confirm ${name}`}
        >
          Confirm
        </Button>
      </div>
    </form>
  );
}
