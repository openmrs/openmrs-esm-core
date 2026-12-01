import React, { cloneElement, forwardRef, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useDateField } from 'react-aria';
import {
  DateFieldContext,
  DateFieldStateContext,
  type DateInputProps,
  DatePickerStateContext,
  Group,
  GroupContext,
  Input,
  InputContext,
  Provider,
  useContextProps,
  useLocale,
} from 'react-aria-components';
import { useDateFieldState } from 'react-stately';
import { createCalendar, type DateValue, toCalendar } from '@internationalized/date';

interface OpenmrsDateInputProps {
  id?: string;
  onChange?: (value: DateValue | null) => void;
}

/**
 * This is just the standard React Aria Components DatePickerInput with an added `onClick` handler to open
 * the calendar when the group is clicked. This is used to emulate Carbon's behaviour in the DatePicker.
 *
 * It also makes sure the picker's value follows what the user sees. React Aria only changes the value once every
 * segment is filled in or every segment is empty, so clearing one segment of a complete date would leave the parent
 * with the old date while the field looks cleared. When that happens we set the picker's value to `null`, while the
 * field keeps the old date as its own value so that the segments that are still filled in are not wiped. Once the
 * date is complete again it is reported, even if it is the same date as before.
 */
export const DatePickerInput = /*#__PURE__*/ forwardRef<HTMLDivElement, DateInputProps & OpenmrsDateInputProps>(
  function DatePickerInput(props, ref) {
    const datePickerState = useContext(DatePickerStateContext)!;
    const [dateFieldProps, fieldRef] = useContextProps(props, ref, DateFieldContext);
    const { locale } = useLocale();

    const pickerValue = datePickerState.value as DateValue | null;
    // The last complete date the picker held. Kept while a segment is cleared so the field doesn't wipe the others.
    const [lastCompleteValue, setLastCompleteValue] = useState<DateValue | null>(pickerValue);
    if (pickerValue && pickerValue !== lastCompleteValue) {
      setLastCompleteValue(pickerValue);
    }
    // True while we've told the picker the value is empty only because part of a complete date was cleared.
    const [isPartial, setIsPartial] = useState(false);

    const state = useDateFieldState({
      ...dateFieldProps,
      value: isPartial ? lastCompleteValue : pickerValue,
      onChange: (value) => {
        setIsPartial(false);
        datePickerState.setValue(value as DateValue | null);
      },
      locale,
      createCalendar,
    });

    const hasEmptySegment = state.segments.some((segment) => segment.isEditable && segment.isPlaceholder);

    // Does what is displayed equal the last complete date? A complete but invalid draft (e.g. 31/02) doesn't.
    let draftMatchesLastCompleteValue = false;
    if (lastCompleteValue) {
      const lastCompleteInFieldCalendar = toCalendar(lastCompleteValue, state.calendar);
      draftMatchesLastCompleteValue = state.segments.every((segment) => {
        switch (segment.type) {
          case 'year':
            return segment.value === lastCompleteInFieldCalendar.year;
          case 'month':
            return segment.value === lastCompleteInFieldCalendar.month;
          case 'day':
            return segment.value === lastCompleteInFieldCalendar.day;
          default:
            return true;
        }
      });
    }

    useEffect(() => {
      if (!isPartial && pickerValue && hasEmptySegment) {
        // A segment of a complete date was cleared: the field keeps the draft, so tell the picker it is empty.
        setIsPartial(true);
        datePickerState.setValue(null);
      } else if (isPartial && lastCompleteValue && !hasEmptySegment && draftMatchesLastCompleteValue) {
        // The date was completed back to the one we were holding. React Aria stays silent about that, so report it.
        setIsPartial(false);
        datePickerState.setValue(lastCompleteValue);
      }
    }, [datePickerState, draftMatchesLastCompleteValue, hasEmptySegment, isPartial, lastCompleteValue, pickerValue]);

    const inputRef = useRef<HTMLInputElement>(null);
    const { fieldProps, inputProps } = useDateField({ ...dateFieldProps, inputRef }, state, fieldRef);

    const onClick = useCallback(() => {
      if (!state.isDisabled) {
        datePickerState.toggle();
      }
    }, []);

    return (
      <Provider
        values={[
          [DateFieldStateContext, state],
          [InputContext, { ...inputProps, ref: inputRef }],
          [GroupContext, { ...fieldProps, ref: fieldRef, isInvalid: state.isInvalid }],
        ]}
      >
        <Group
          {...props}
          id={props.id}
          ref={ref}
          slot={props.slot || undefined}
          className={props.className}
          isDisabled={state.isDisabled}
          isInvalid={state.isInvalid}
          onClick={onClick}
          onChange={undefined}
        >
          {state.segments.map((segment, i) => cloneElement(props.children(segment), { key: i }))}
        </Group>
        <Input />
      </Provider>
    );
  },
);
