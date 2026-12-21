import { DialogFilter } from "@tauri-apps/plugin-dialog";
import { JSX } from "solid-js";

export type ButtonVariants = "glass" | "solid" | "bordered";

export interface CheckboxProps {
  checked: boolean;
  ariaLabel?: string;
  action?: (...args: any[]) => void | Promise<void>;
}

export interface CheckboxClassicProps {
  checked: boolean;
  label?: string;
  action?: (checked: boolean) => void | Promise<void>;
  disabled?: boolean;
}

export interface DropdownProps<T = string> {
  variant?: ButtonProps["variant"];
  list: T[];
  activeItem?: T;
  onListChange: (item: T) => void | Promise<void>;
  itemLabel?: (item: T) => string;
  inline?: boolean;
  disabled?: boolean;
  placeholder?: string;
  removableList?: T[];
  onRemove?: (item: T) => Promise<void> | void;
  buttonClass?: string;
  panelClass?: string;
}

export interface ButtonProps {
  onPointerDown?: JSX.EventHandler<HTMLButtonElement, PointerEvent>;
  onKeyDown?: JSX.EventHandler<HTMLButtonElement, KeyboardEvent>;
  type?: "button" | "submit" | "reset";
  title?: string;
  ariaPressed?: boolean;
  ariaExpanded?: boolean;
  ariaLabel?: string;
  id?: string;
  class?: string;
  onClick?: (e: MouseEvent) => void;
  label?: string | JSX.Element;
  disabled?: boolean;
  variant?: "glass" | "solid" | "bordered" | "quiet";
  size?: "sm" | "md" | "lg";
  icon?: JSX.Element;
  notRounded?: boolean;
}

export interface RangeSliderProps {
  ariaLabel?: string;
  ariaValueText?: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  onInput: (value: number) => void;
  class?: string;
}

export interface PathInputProps {
  ariaLabel?: string;
  onFileSelected?: (path: string) => void;
  onError?: (error: unknown) => void;
  value?: string;
  placeholder?: string;
  initialPath?: string;
  isDirectory?: boolean;
  multipleFiles?: boolean;
  filters?: DialogFilter[];
  onPathChange?: (path: string, isValid: boolean) => void;
  isValidPath?: boolean;
  class?: string;
}

export interface TextInputProps {
  type?: "text" | "password";
  id?: string;
  ariaLabel?: string;
  value: string;
  class?: string;
  placeholder?: string;
  disabled?: boolean;
  onInput?: (value: string) => void;
}

export interface NumericalInputProps {
  value: number;
  min?: number;
  max?: number;
  step?: number;
  valueType?: string;
  onInput: (value: number) => void | Promise<void>;
  onBlur?: () => void | Promise<void>;
  class?: string;
  unit?: boolean;
  isDirty?: boolean;
  savePulse?: boolean;
}

export interface IpAddressInputProps {
  value: string;
  action?: (e: InputEvent) => void | Promise<void>;
  disabled?: boolean;
  isDirty?: boolean;
  savePulse?: boolean;
}

export interface SliderProps {
  memoryKey: string;
  images: string[];
  titles: string[];
  hrefs: string[];
  filePath?: string;
}

export interface DualRangeSliderProps {
  min: number;
  max: number;
  minValue: number;
  maxValue: number;
  step?: number;
  onMinChange: (value: number) => void;
  onMaxChange: (value: number) => void;
  onChangeComplete?: () => void;
  formatValue?: (value: number) => string;
  label?: string;
  class?: string;
}

export interface MultiSelectDropdownProps {
  variant?: ButtonProps["variant"];
  options: string[];
  selected: string[];
  onChange: (selected: string[]) => void;
  placeholder?: string;
  class?: string;
}
