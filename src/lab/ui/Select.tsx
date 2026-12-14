'use client';

import { useId, useMemo, useRef, useState } from 'react';
import { Combobox } from '@base-ui/react/combobox';
import { Select } from '@base-ui/react/select';
import { Check, ChevronDown, LoaderCircle, Search, X } from 'lucide-react';
import { cn } from './cn';
import './select.css';

export type SelectOption = {
  value: string;
  label: string;
  description?: string;
  group?: string;
  disabled?: boolean;
};

export type LabSelectProps = {
  value: string;
  onValueChange: (value: string) => void;
  options: readonly SelectOption[];
  label: string;
  ariaLabel?: string;
  id?: string;
  name?: string;
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  loading?: boolean;
  error?: string;
  hint?: string;
  variant?: 'light' | 'dark';
  size?: 'sm' | 'md';
  labelHidden?: boolean;
  clearable?: boolean;
  emptyText?: string;
  className?: string;
  portalContainer?: HTMLElement | null;
};

type OptionGroup = { value: string; items: SelectOption[] };

function groupOptions(options: readonly SelectOption[]): OptionGroup[] {
  const groups = new Map<string, SelectOption[]>();
  for (const option of options) {
    const key = option.group || '';
    const items = groups.get(key) || [];
    items.push(option);
    groups.set(key, items);
  }
  return [...groups].map(([value, items]) => ({ value, items }));
}

function portalTarget(trigger: HTMLElement | null, provided?: HTMLElement | null) {
  // A portal outside a native modal becomes inert, regardless of its z-index.
  // Base UI dialogs use their floating tree to manage body-portaled children.
  // Match closed native dialogs too: the trigger ref is attached before showModal().
  return (
    provided ??
    trigger?.closest<HTMLElement>('dialog') ??
    trigger?.closest<HTMLElement>('main') ??
    undefined
  );
}

function OptionText({ option, descriptionId }: { option: SelectOption; descriptionId: string }) {
  return (
    <span className="lab-choice-item-copy">
      <span className="lab-choice-item-label">{option.label}</span>
      {option.description && (
        <span className="lab-choice-item-description" id={descriptionId} aria-hidden="true">
          {option.description}
        </span>
      )}
    </span>
  );
}

function FieldMessage({ id, error, hint }: { id: string; error?: string; hint?: string }) {
  if (!error && !hint) return null;
  return (
    <span
      id={id}
      className={cn('lab-choice-message', error && 'is-error')}
      role={error ? 'alert' : undefined}
    >
      {error || hint}
    </span>
  );
}

export function LabSelect({
  value,
  onValueChange,
  options,
  label,
  ariaLabel,
  id,
  name,
  placeholder = 'Choose an option',
  disabled = false,
  required = false,
  loading = false,
  error,
  hint,
  variant = 'light',
  size = 'md',
  labelHidden = false,
  clearable = false,
  emptyText = 'No options available',
  className,
  portalContainer,
}: LabSelectProps) {
  const generatedId = useId();
  const fieldId = id || 'select-' + generatedId;
  const messageId = fieldId + '-message';
  const groups = useMemo(() => groupOptions(options), [options]);
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);
  const selected = options.some((option) => option.value === value) ? value : null;
  const [open, setOpen] = useState(false);
  const inactive = disabled || loading;
  return (
    <div className={cn('lab-choice', className)} data-variant={variant} data-size={size}>
      <Select.Root<string>
        value={selected}
        onValueChange={(next) => onValueChange(next ?? '')}
        items={options}
        name={name}
        required={required}
        disabled={inactive}
        open={open}
        onOpenChange={setOpen}
        modal={false}
      >
        {ariaLabel ? (
          <label
            htmlFor={fieldId}
            className={cn('lab-choice-label', labelHidden && 'lab-choice-sr-only')}
          >
            {label}
            {required && <span aria-hidden="true"> *</span>}
          </label>
        ) : (
          <Select.Label className={cn('lab-choice-label', labelHidden && 'lab-choice-sr-only')}>
            {label}
            {required && <span aria-hidden="true"> *</span>}
          </Select.Label>
        )}
        <div className="lab-choice-trigger-row">
          <Select.Trigger
            ref={setTrigger}
            id={fieldId}
            className="lab-choice-trigger"
            aria-label={ariaLabel}
            aria-describedby={error || hint ? messageId : undefined}
            aria-invalid={!!error || undefined}
            aria-busy={loading || undefined}
          >
            <Select.Value
              className="lab-choice-value"
              placeholder={loading ? 'Loading choices…' : placeholder}
            />
            <Select.Icon className="lab-choice-icon">
              {loading ? (
                <LoaderCircle size={15} aria-hidden="true" />
              ) : (
                <ChevronDown size={15} aria-hidden="true" />
              )}
            </Select.Icon>
          </Select.Trigger>
          {clearable && selected !== null && !inactive && (
            <button
              type="button"
              className="lab-choice-clear"
              aria-label={'Clear ' + label}
              onClick={() => {
                onValueChange('');
                trigger?.focus();
              }}
            >
              <X size={14} aria-hidden="true" />
            </button>
          )}
        </div>
        <Select.Portal container={portalTarget(trigger, portalContainer)}>
          <Select.Positioner
            className="lab-choice-positioner"
            role="region"
            aria-label={label + ' choices'}
            align="start"
            sideOffset={6}
            collisionPadding={12}
            alignItemWithTrigger={false}
            positionMethod="fixed"
          >
            <Select.Popup
              className="lab-choice-popup"
              data-variant={variant}
              data-lab-select-popup=""
              aria-busy={loading || undefined}
            >
              <Select.List className="lab-choice-list">
                {groups.map((group) => (
                  <Select.Group className="lab-choice-group" key={group.value}>
                    {group.value && (
                      <Select.GroupLabel className="lab-choice-group-label">
                        {group.value}
                      </Select.GroupLabel>
                    )}
                    {group.items.map((option) => {
                      const descriptionId = fieldId + '-option-' + encodeURIComponent(option.value);
                      return (
                        <Select.Item
                          key={option.value}
                          value={option.value}
                          label={option.label}
                          disabled={option.disabled}
                          className="lab-choice-item"
                          aria-describedby={option.description ? descriptionId : undefined}
                        >
                          <Select.ItemIndicator className="lab-choice-check">
                            <Check size={15} aria-hidden="true" />
                          </Select.ItemIndicator>
                          <Select.ItemText>
                            <OptionText option={option} descriptionId={descriptionId} />
                          </Select.ItemText>
                        </Select.Item>
                      );
                    })}
                  </Select.Group>
                ))}
                {options.length === 0 && (
                  <div className="lab-choice-empty" role="status">
                    {loading ? 'Loading choices…' : emptyText}
                  </div>
                )}
              </Select.List>
            </Select.Popup>
          </Select.Positioner>
        </Select.Portal>
      </Select.Root>
      <FieldMessage id={messageId} error={error} hint={hint} />
    </div>
  );
}

export function SearchSelect({
  value,
  onValueChange,
  options,
  label,
  ariaLabel,
  id,
  name,
  placeholder = 'Choose an option',
  disabled = false,
  required = false,
  loading = false,
  error,
  hint,
  variant = 'light',
  size = 'md',
  labelHidden = false,
  clearable = false,
  emptyText = 'No matching options',
  className,
  portalContainer,
}: LabSelectProps) {
  const generatedId = useId();
  const fieldId = id || 'search-select-' + generatedId;
  const messageId = fieldId + '-message';
  const groups = useMemo(() => groupOptions(options), [options]);
  const selected = options.find((option) => option.value === value) ?? null;
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);
  const input = useRef<HTMLInputElement | null>(null);
  const [open, setOpen] = useState(false);
  const inactive = disabled || loading;
  const { contains } = Combobox.useFilter({ sensitivity: 'base' });
  return (
    <div className={cn('lab-choice', className)} data-variant={variant} data-size={size}>
      <Combobox.Root<SelectOption>
        items={groups}
        value={selected}
        onValueChange={(next) => onValueChange(next?.value ?? '')}
        itemToStringLabel={(option) => option.label}
        itemToStringValue={(option) => option.value}
        isItemEqualToValue={(option, other) => option.value === other.value}
        filter={(option, query) =>
          contains(
            [option.label, option.value, option.description, option.group]
              .filter(Boolean)
              .join(' '),
            query,
          )
        }
        name={name}
        required={required}
        disabled={inactive}
        open={open}
        onOpenChange={setOpen}
      >
        {ariaLabel ? (
          <label
            htmlFor={fieldId}
            className={cn('lab-choice-label', labelHidden && 'lab-choice-sr-only')}
          >
            {label}
            {required && <span aria-hidden="true"> *</span>}
          </label>
        ) : (
          <Combobox.Label className={cn('lab-choice-label', labelHidden && 'lab-choice-sr-only')}>
            {label}
            {required && <span aria-hidden="true"> *</span>}
          </Combobox.Label>
        )}
        <Combobox.Trigger
          ref={setTrigger}
          id={fieldId}
          className="lab-choice-trigger"
          aria-label={ariaLabel}
          aria-describedby={error || hint ? messageId : undefined}
          aria-invalid={!!error || undefined}
          aria-busy={loading || undefined}
        >
          <span className="lab-choice-value">
            <Combobox.Value placeholder={loading ? 'Loading choices…' : placeholder} />
          </span>
          <Combobox.Icon className="lab-choice-icon">
            {loading ? (
              <LoaderCircle size={15} aria-hidden="true" />
            ) : (
              <ChevronDown size={15} aria-hidden="true" />
            )}
          </Combobox.Icon>
        </Combobox.Trigger>
        <Combobox.Portal container={portalTarget(trigger, portalContainer)}>
          <Combobox.Positioner
            className="lab-choice-positioner"
            align="start"
            sideOffset={6}
            collisionPadding={12}
            positionMethod="fixed"
          >
            <Combobox.Popup
              className="lab-choice-popup"
              data-variant={variant}
              data-lab-select-popup=""
              initialFocus={input}
              aria-label={label + ' choices'}
              aria-busy={loading || undefined}
            >
              <div className="lab-choice-search-row">
                <Search size={15} aria-hidden="true" />
                <Combobox.Input
                  ref={input}
                  className="lab-choice-search"
                  aria-label={'Search ' + label}
                  placeholder="Search by name or detail…"
                  autoComplete="off"
                />
                {clearable && selected !== null && (
                  <Combobox.Clear className="lab-choice-clear" aria-label={'Clear ' + label}>
                    <X size={14} aria-hidden="true" />
                  </Combobox.Clear>
                )}
              </div>
              <Combobox.Empty>
                <div className="lab-choice-empty">{loading ? 'Loading choices…' : emptyText}</div>
              </Combobox.Empty>
              <Combobox.List className="lab-choice-list">
                {(group: OptionGroup) => (
                  <Combobox.Group
                    className="lab-choice-group"
                    key={group.value}
                    items={group.items}
                  >
                    {group.value && (
                      <Combobox.GroupLabel className="lab-choice-group-label">
                        {group.value}
                      </Combobox.GroupLabel>
                    )}
                    <Combobox.Collection>
                      {(option: SelectOption) => {
                        const descriptionId =
                          fieldId + '-option-' + encodeURIComponent(option.value);
                        return (
                          <Combobox.Item
                            key={option.value}
                            value={option}
                            disabled={option.disabled}
                            className="lab-choice-item"
                            aria-describedby={option.description ? descriptionId : undefined}
                          >
                            <Combobox.ItemIndicator className="lab-choice-check">
                              <Check size={15} aria-hidden="true" />
                            </Combobox.ItemIndicator>
                            <OptionText option={option} descriptionId={descriptionId} />
                          </Combobox.Item>
                        );
                      }}
                    </Combobox.Collection>
                  </Combobox.Group>
                )}
              </Combobox.List>
            </Combobox.Popup>
          </Combobox.Positioner>
        </Combobox.Portal>
      </Combobox.Root>
      <FieldMessage id={messageId} error={error} hint={hint} />
    </div>
  );
}
