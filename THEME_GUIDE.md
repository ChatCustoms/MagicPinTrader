# MagicPinTrader Theme Guide

## Brand Colors

Your MagicPinTrader theme is now configured with the official brand colors:

### Color Palette

| Color | Name | HEX | RGB | Usage |
|-------|------|-----|-----|-------|
| Primary Blue | Deep royal background | `#1E4AA8` | `30, 74, 168` | Hero sections, headers, main CTAs |
| Accent Red | Outer ring & pin outline | `#C53A26` | `197, 58, 38` | Limited use for action emphasis, trade status |
| Gold Stars | Sparkles / highlight text | `#F2B632` | `242, 182, 50` | Highlights, hover states, icons, spark accents |
| Cream White | Text / background | `#F9F5E8` | `249, 245, 232` | Default background and card base |

## Using Colors in Your Components

### Tailwind Classes

The colors are available as Tailwind CSS utilities:

```jsx
// Primary Blue
<div className="bg-primary text-primary-foreground">
  Hero Section
</div>

// Gold Accent
<button className="bg-secondary text-secondary-foreground hover:bg-accent">
  Click me
</button>

// Custom Magic Colors (direct access)
<div className="bg-magic-blue text-magic-cream">
  Custom component
</div>

// Cards with cream background
<div className="bg-card text-card-foreground border-border">
  Card content
</div>

// Destructive actions (red)
<button className="bg-destructive text-destructive-foreground">
  Delete
</button>
```

### Available Color Classes

- `bg-magic-blue` / `text-magic-blue` - Deep royal blue (#1E4AA8)
- `bg-magic-red` / `text-magic-red` - Accent red (#C53A26)
- `bg-magic-gold` / `text-magic-gold` - Gold sparkles (#F2B632)
- `bg-magic-cream` / `text-magic-cream` - Cream background (#F9F5E8)

## Typography

### Font Families

Three custom fonts are now available:

1. **Inter** (Body/UI text) - `font-sans`
2. **Cinzel Decorative** (Headings) - `font-heading`
3. **Great Vibes** (Magic flair) - `font-accent`

### Usage Examples

```jsx
// Body text (default)
<p className="font-sans">
  Regular body text using Inter
</p>

// Elegant headings
<h1 className="font-heading text-4xl font-bold text-primary">
  MagicPinTrader
</h1>

// Magical accent text
<span className="font-accent text-2xl text-magic-gold">
  Special Offer!
</span>
```

### Typography Scale

```jsx
// Display
<h1 className="font-heading text-6xl font-black">Display</h1>

// Heading 1
<h1 className="font-heading text-4xl font-bold">Heading 1</h1>

// Heading 2
<h2 className="font-heading text-3xl font-bold">Heading 2</h2>

// Heading 3
<h3 className="font-heading text-2xl font-semibold">Heading 3</h3>

// Body Large
<p className="text-lg">Large body text</p>

// Body
<p className="text-base">Regular body text</p>

// Small
<p className="text-sm text-muted-foreground">Small text</p>
```

## Component Examples

### Hero Section
```jsx
<section className="bg-primary text-primary-foreground py-20">
  <h1 className="font-heading text-6xl font-black mb-4">
    MagicPinTrader
  </h1>
  <p className="font-accent text-3xl text-magic-gold">
    Where Magic Meets Trading
  </p>
  <button className="mt-8 bg-secondary text-secondary-foreground px-8 py-3 rounded-lg hover:bg-accent transition-colors">
    Start Trading
  </button>
</section>
```

### Card Component
```jsx
<div className="bg-card border border-border rounded-lg p-6 shadow-sm">
  <h3 className="font-heading text-xl font-bold text-card-foreground mb-2">
    Pin Title
  </h3>
  <p className="text-muted-foreground mb-4">
    Pin description
  </p>
  <span className="inline-block bg-magic-gold text-primary px-3 py-1 rounded-full text-sm font-semibold">
    Limited Edition
  </span>
</div>
```

### Button Variants
```jsx
// Primary CTA
<button className="bg-primary text-primary-foreground hover:bg-primary/90">
  Primary Action
</button>

// Gold Accent
<button className="bg-secondary text-secondary-foreground hover:bg-accent">
  Secondary Action
</button>

// Destructive
<button className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
  Delete
</button>

// Outline
<button className="border-2 border-primary text-primary hover:bg-primary hover:text-primary-foreground">
  Outline Button
</button>
```

## Design Guidelines

### Color Usage
- **Primary blue**: Use for hero sections, headers, main CTAs, and primary navigation
- **Gold**: Use for highlights, hover states, icons, and accent elements
- **Red**: Use sparingly for action emphasis (delete buttons, urgent notifications, active trade status)
- **Cream**: Default background and card base

### Font Pairing
- **Headings**: Use Cinzel Decorative for that elegant Disney vibe
- **Body/UI**: Use Inter for clean, readable interface text
- **Accent text**: Use Great Vibes sparingly for magical flair (taglines, special offers)

### Avoid
- Pairing with black or neon colors (breaks the vintage-Disney feel)
- Overusing the accent font (Great Vibes) - it should be special
- Using red (#C53A26) as a primary color - it's for accents only

## Dark Mode

The theme automatically supports dark mode with adjusted values:
- Background becomes a darker blue (#142C62)
- Cards are slightly lighter than background
- Text switches to cream
- Gold accents remain vibrant for visibility

## CSS Variables

All colors are available as CSS variables:

```css
/* Brand colors */
var(--magic-blue)
var(--magic-red)
var(--magic-gold)
var(--magic-cream)

/* Semantic colors */
var(--background)
var(--foreground)
var(--primary)
var(--secondary)
var(--accent)
var(--destructive)
var(--border)
```
