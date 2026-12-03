"use client"

import * as React from "react"
import { Combobox } from "@base-ui/react/combobox"
import { CheckIcon, ChevronDownIcon } from "lucide-react"
import { cn } from "cn"

export interface SearchSelectOption {
  value: string
  label: string
}

/**
 * Selector con buscador (Combobox de Base UI). Para listas largas donde el
 * Select simple obliga a recorrer todo (obras, formularios). Las opciones
 * largas se muestran completas en varias líneas.
 */
export function SearchSelect({
  options,
  value,
  onValueChange,
  placeholder = "Selecciona…",
  emptyText = "Sin resultados",
  className,
  popupClassName,
  "aria-label": ariaLabel,
}: {
  options: SearchSelectOption[]
  value: string | null
  onValueChange: (value: string) => void
  placeholder?: string
  emptyText?: string
  className?: string
  popupClassName?: string
  "aria-label"?: string
}) {
  const selected = React.useMemo(
    () => options.find((o) => o.value === value) ?? null,
    [options, value]
  )

  return (
    <Combobox.Root
      items={options}
      value={selected}
      onValueChange={(o: SearchSelectOption | null) => {
        if (o) onValueChange(o.value)
      }}
      itemToStringLabel={(o: SearchSelectOption) => o.label}
      isItemEqualToValue={(a: SearchSelectOption, b: SearchSelectOption) => a.value === b.value}
    >
      <div className={cn("relative", className)}>
        <Combobox.Input
          placeholder={placeholder}
          aria-label={ariaLabel}
          className="h-10 w-full truncate rounded-lg border border-input bg-transparent py-2 pr-9 pl-2.5 text-sm outline-none transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30"
          onFocus={(e) => e.currentTarget.select()}
        />
        <Combobox.Trigger
          aria-label="Abrir opciones"
          className="absolute inset-y-0 right-0 flex w-9 items-center justify-center text-muted-foreground"
        >
          <ChevronDownIcon className="size-4" />
        </Combobox.Trigger>
      </div>
      <Combobox.Portal>
        <Combobox.Positioner sideOffset={4} align="start" className="isolate z-50">
          <Combobox.Popup
            className={cn(
              "max-h-[min(var(--available-height),26rem)] w-[max(var(--anchor-width),20rem)] max-w-[calc(100vw-2rem)] overflow-y-auto rounded-lg bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10",
              popupClassName
            )}
          >
            <Combobox.Empty className="px-2.5 py-2 text-sm text-muted-foreground empty:hidden">
              {emptyText}
            </Combobox.Empty>
            <Combobox.List>
              {(o: SearchSelectOption) => (
                <Combobox.Item
                  key={o.value}
                  value={o}
                  className="relative flex cursor-default items-start gap-2 rounded-md py-1.5 pr-8 pl-2.5 text-sm outline-none select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground"
                >
                  <span className="whitespace-normal">{o.label}</span>
                  <Combobox.ItemIndicator className="absolute top-2 right-2">
                    <CheckIcon className="size-4" />
                  </Combobox.ItemIndicator>
                </Combobox.Item>
              )}
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  )
}
