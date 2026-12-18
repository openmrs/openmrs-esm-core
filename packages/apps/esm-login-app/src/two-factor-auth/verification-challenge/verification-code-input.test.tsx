import React, { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import VerificationCodeInput from './verification-code-input.component';

interface HarnessProps {
  initialValue?: string;
  onChange?: (value: string) => void;
  length?: number;
  disabled?: boolean;
  helperText?: React.ReactNode;
  invalid?: boolean;
  invalidText?: React.ReactNode;
}

const ControlledHarness: React.FC<HarnessProps> = ({
  initialValue = '',
  onChange,
  length = 6,
  disabled,
  helperText,
  invalid,
  invalidText,
}) => {
  const [value, setValue] = useState(initialValue);

  const handleChange = (next: string) => {
    setValue(next);
    onChange?.(next);
  };

  return (
    <VerificationCodeInput
      value={value}
      onChange={handleChange}
      length={length}
      disabled={disabled}
      helperText={helperText}
      invalid={invalid}
      invalidText={invalidText}
    />
  );
};

describe('VerificationCodeInput', () => {
  it('should render 6 input boxes with autoComplete="one-time-code" only on the first box', () => {
    render(<ControlledHarness />);

    const inputs = screen.getAllByRole('textbox');
    expect(inputs).toHaveLength(6);
    expect(inputs[0]).toHaveAttribute('autocomplete', 'one-time-code');
    for (let i = 1; i < inputs.length; i++) {
      expect(inputs[i]).toHaveAttribute('autocomplete', 'off');
    }
  });

  it('should advance focus to the next input box', async () => {
    const user = userEvent.setup();
    render(<ControlledHarness />);

    const inputs = screen.getAllByRole('textbox');
    const firstInput = inputs[0];
    const secondInput = inputs[1];

    await user.type(firstInput, '4');
    expect(firstInput).toHaveValue('4');
    expect(secondInput).toHaveFocus();
  });

  it('should ignore non-numeric characters', async () => {
    const user = userEvent.setup();
    render(<ControlledHarness />);

    const inputs = screen.getAllByRole('textbox');
    const firstInput = inputs[0];

    await user.type(firstInput, 'A');
    await user.type(firstInput, ' ');
    expect(firstInput).toHaveValue('');
    expect(firstInput).toHaveFocus();
  });

  it('should handle pasting a valid code', async () => {
    const user = userEvent.setup();
    const onChangeMock = vi.fn();
    render(<ControlledHarness onChange={onChangeMock} />);

    const inputs = screen.getAllByRole('textbox');
    const firstInput = inputs[0];

    await user.click(firstInput);
    await user.paste('123456');
    expect(inputs[0]).toHaveValue('1');
    expect(inputs[5]).toHaveValue('6');
    expect(onChangeMock).toHaveBeenCalledTimes(1);
    expect(onChangeMock).toHaveBeenCalledWith('123456');
  });

  it('should allow arrow key navigations', async () => {
    const user = userEvent.setup();
    render(<ControlledHarness />);

    const inputs = screen.getAllByRole('textbox');
    const secondInput = inputs[1];
    const thirdInput = inputs[2];

    await user.click(secondInput);
    expect(secondInput).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    expect(thirdInput).toHaveFocus();
    await user.keyboard('{ArrowLeft}');
    expect(secondInput).toHaveFocus();
  });

  it('should clear previous box value and focus when backspace is pressed', async () => {
    const user = userEvent.setup();
    render(<ControlledHarness />);

    const inputs = screen.getAllByRole('textbox');
    const firstInput = inputs[0];
    const secondInput = inputs[1];

    await user.type(firstInput, '7');
    expect(firstInput).toHaveValue('7');
    expect(secondInput).toHaveFocus();
    await user.keyboard('{Backspace}');
    expect(firstInput).toHaveFocus();
    expect(firstInput).toHaveValue('7');
    await user.keyboard('{Backspace}');
    expect(firstInput).toHaveValue('');
  });

  it('should clamp typing in a later empty box to the next sequential slot', async () => {
    const user = userEvent.setup();
    const onChangeMock = vi.fn();
    render(<ControlledHarness onChange={onChangeMock} />);

    const codeInputs = screen.getAllByRole('textbox');

    await user.type(codeInputs[5], '1');
    expect(codeInputs[0]).toHaveValue('1');
    expect(codeInputs[5]).toHaveValue('');
    expect(onChangeMock).toHaveBeenLastCalledWith('1');

    await user.type(codeInputs[1], '2');
    await user.type(codeInputs[2], '3');
    await user.type(codeInputs[3], '4');
    await user.type(codeInputs[4], '5');
    await user.type(codeInputs[5], '6');
    expect(onChangeMock).toHaveBeenLastCalledWith('123456');
  });

  it('should handle 6-digit autofill on box 0', () => {
    const onChangeMock = vi.fn();
    render(<ControlledHarness onChange={onChangeMock} />);

    const inputs = screen.getAllByRole('textbox');
    fireEvent.change(inputs[0], { target: { value: '123456' } });

    expect(onChangeMock).toHaveBeenCalledWith('123456');
    expect(inputs[0]).toHaveValue('1');
    expect(inputs[1]).toHaveValue('2');
    expect(inputs[2]).toHaveValue('3');
    expect(inputs[3]).toHaveValue('4');
    expect(inputs[4]).toHaveValue('5');
    expect(inputs[5]).toHaveValue('6');
    expect(inputs[5]).toHaveFocus();
  });

  it('should sanitize spaces and dashes on paste and autofill', async () => {
    const user = userEvent.setup();
    const onChangeMock = vi.fn();
    render(<ControlledHarness onChange={onChangeMock} />);

    const inputs = screen.getAllByRole('textbox');
    await user.click(inputs[0]);
    await user.paste('123 456');
    expect(onChangeMock).toHaveBeenLastCalledWith('123456');
    expect(inputs[5]).toHaveValue('6');

    fireEvent.change(inputs[0], { target: { value: '654-321' } });
    expect(onChangeMock).toHaveBeenLastCalledWith('654321');
    expect(inputs[0]).toHaveValue('6');
    expect(inputs[5]).toHaveValue('1');
  });

  it('should handle fewer than 6 digits on autofill and paste', async () => {
    const user = userEvent.setup();
    const onChangeMock = vi.fn();
    render(<ControlledHarness onChange={onChangeMock} />);

    const inputs = screen.getAllByRole('textbox');
    fireEvent.change(inputs[0], { target: { value: '123' } });
    expect(onChangeMock).toHaveBeenLastCalledWith('123');
    expect(inputs[0]).toHaveValue('1');
    expect(inputs[2]).toHaveValue('3');
    expect(inputs[3]).toHaveValue('');
    expect(inputs[3]).toHaveFocus();

    await user.click(inputs[0]);
    await user.paste('45');
    expect(onChangeMock).toHaveBeenLastCalledWith('45');
    expect(inputs[0]).toHaveValue('4');
    expect(inputs[1]).toHaveValue('5');
    expect(inputs[2]).toHaveValue('');
    expect(inputs[2]).toHaveFocus();
  });

  it('should truncate more than 6 digits on autofill and paste', async () => {
    const user = userEvent.setup();
    const onChangeMock = vi.fn();
    render(<ControlledHarness onChange={onChangeMock} />);

    const inputs = screen.getAllByRole('textbox');
    fireEvent.change(inputs[0], { target: { value: '12345678' } });
    expect(onChangeMock).toHaveBeenLastCalledWith('123456');
    expect(inputs[5]).toHaveValue('6');
    expect(inputs[5]).toHaveFocus();

    await user.click(inputs[0]);
    await user.paste('98765432');
    expect(onChangeMock).toHaveBeenLastCalledWith('987654');
    expect(inputs[0]).toHaveValue('9');
    expect(inputs[5]).toHaveValue('4');
  });

  it('should allow typing over an already filled box (before or after existing digit)', async () => {
    const user = userEvent.setup();
    const onChangeMock = vi.fn();
    render(<ControlledHarness initialValue="123456" onChange={onChangeMock} />);

    const inputs = screen.getAllByRole('textbox');
    await user.type(inputs[0], '9');
    expect(onChangeMock).toHaveBeenLastCalledWith('923456');
    expect(inputs[0]).toHaveValue('9');
    expect(inputs[1]).toHaveFocus();

    // Typing before an existing digit should replace with the newly typed digit
    fireEvent.change(inputs[1], { target: { value: '82' } });
    expect(onChangeMock).toHaveBeenLastCalledWith('983456');
    expect(inputs[1]).toHaveValue('8');
    expect(inputs[2]).toHaveFocus();
  });

  it('should spread a 2-digit non-paste input into an empty box across two boxes', () => {
    const onChangeMock = vi.fn();
    render(<ControlledHarness onChange={onChangeMock} />);

    const inputs = screen.getAllByRole('textbox');
    fireEvent.change(inputs[0], { target: { value: '42' } });

    expect(onChangeMock).toHaveBeenLastCalledWith('42');
    expect(inputs[0]).toHaveValue('4');
    expect(inputs[1]).toHaveValue('2');
    expect(inputs[2]).toHaveFocus();
  });

  it('should not erase a selected filled box when a non-digit is typed', () => {
    const onChangeMock = vi.fn();
    render(<ControlledHarness initialValue="123456" onChange={onChangeMock} />);

    const inputs = screen.getAllByRole('textbox');
    fireEvent.change(inputs[2], { target: { value: 'A' } });

    expect(onChangeMock).not.toHaveBeenCalled();
    expect(inputs[2]).toHaveValue('3');
  });

  it('should clear all boxes when value is reset programmatically', () => {
    const onChangeMock = vi.fn();
    const { rerender } = render(<VerificationCodeInput value="123456" onChange={onChangeMock} />);

    const inputs = screen.getAllByRole('textbox');
    expect(inputs[0]).toHaveValue('1');
    expect(inputs[5]).toHaveValue('6');

    rerender(<VerificationCodeInput value="" onChange={onChangeMock} />);
    inputs.forEach((input) => {
      expect(input).toHaveValue('');
    });
  });

  it('should support disabled, helperText, invalid, and invalidText props', () => {
    render(
      <ControlledHarness disabled helperText="Code expires in 30s" invalid invalidText="Invalid verification code" />,
    );

    const inputs = screen.getAllByRole('textbox');
    inputs.forEach((input) => {
      expect(input).toBeDisabled();
      expect(input).toHaveAttribute('aria-invalid', 'true');
      expect(input).toHaveAccessibleDescription(/Invalid verification code.*Code expires in 30s|Code expires in 30s/);
    });

    expect(screen.getByText('Code expires in 30s')).toBeInTheDocument();
    expect(screen.getByText('Invalid verification code')).toHaveAttribute('role', 'alert');
  });
});
