[O3 Framework](../API.md) / ExtensionSlot

# Function: ExtensionSlot()

> **ExtensionSlot**(`__namedParameters`): `Element`

Defined in: [packages/framework/esm-react-utils/src/ExtensionSlot.tsx:82](https://github.com/openmrs/openmrs-esm-core/blob/main/packages/framework/esm-react-utils/src/ExtensionSlot.tsx#L82)

An [extension slot](https://o3-docs.openmrs.org/en-US/docs/extension-system).
A place with a name. Extensions that get connected to that name
will be rendered into this.

## Parameters

### \_\_namedParameters

[`ExtensionSlotProps`](../interfaces/ExtensionSlotProps.md)

## Returns

`Element`

## Examples

Passing a react node as children

```tsx
<ExtensionSlot name="Foo">
  <div style={{ width: 10rem }}>
    <Extension />
  </div>
</ExtensionSlot>
```

Rendering a fallback when no extensions are connected

```tsx
<ExtensionSlot name="Foo" fallback={<DefaultFoo />} />
```

Passing a function as children

```tsx
<ExtensionSlot name="Bar">
  {(extension) => (
    <h1>{extension.name}</h1>
    <div style={{ color: extension.meta.color }}>
      <Extension />
    </div>
  )}
</ExtensionSlot>
```
