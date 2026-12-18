"use client";

import { useEffect, useState } from "react";
import { Code, Plus, Check, AlertCircle, Palette } from "lucide-react";
import { useEditorStore } from "@/components/openpage/store/editorStore";
import { elementKey } from "@/lib/openpage/element-style";
import { toast } from "sonner";
import type { BlockConfig, BlockType } from "@/components/openpage/blocks/types";
import { useConfigStore } from "@/components/openpage/store/configStore";
import { Section } from "./shared-components";
import { ElementListEditor } from "./ElementListEditor";
import { MediaPicker } from "@/components/media-picker";
import { type FormDefinition } from "@/lib/openpage/forms-store";
import { useBuilderLeadForms } from "@/components/openpage/builder/forms-context";
import { DynamicDataPicker } from "./DynamicDataPicker";
import { CUSTOM_FIELDS_KEY, customFieldKeys } from "@/components/openpage/blocks/CustomFields";
import { FlexItemsControls } from "./FlexItemsControls";
import { FLEX_LAYOUT_KEYS, readFlexLayout } from "@/lib/openpage/flex-layout";
import { isDivBlock } from "@/lib/openpage/block-factory";
import { readColumnStyle } from "@/lib/openpage/column-style";
import { ColumnBackgroundControls } from "./ColumnBackgroundControls";
import {
  FLOOR_PLAN_FIELDS,
  AMENITY_FIELDS,
  ICON_BOX_FIELDS,
  PRICING_TIER_FIELDS,
  RE_PRICING_CARD_FIELDS,
  TESTIMONIAL_FIELDS,
  OVERVIEW_HIGHLIGHT_FIELDS,
  OVERVIEW_SLIDE_FIELDS,
  FEATURE_FIELDS,
  FOOTER_LINK_FIELDS,
  FOOTER_SOCIAL_FIELDS,
  FOOTER_COLUMN_FIELDS,
  type ItemFieldDef,
} from "./field-helpers";
import { ELEMENT_ITEM_FIELDS, ELEMENT_ITEM_SUB_ELEMENTS, ELEMENT_ITEM_TEMPLATES } from "./element-fields";
import { parseNavLines, serializeNavLines, type NavLine } from "@/lib/openpage/nav-lines";
import { VARIANT_CONTENT_KEY } from "@/lib/openpage/variant-content";
import { LinkLinesField } from "./LinkLinesField";
import { IPX_FIELD_VARIANTS, IPX_INSPECTOR_FIELDS, IPX_KNOWN_VARIANTS, ipxItemFieldsFor } from "@/lib/openpage/ipixxel-blocks";

/** Explicit item fields for a block's list, keyed `${blockType}.${propKey}`. */
const ITEM_FIELDS: Record<string, ItemFieldDef[]> = {
  'floor-plans.items': FLOOR_PLAN_FIELDS,
  'amenities.items': AMENITY_FIELDS,
  'icon-box.items': ICON_BOX_FIELDS,
  'pricing.tiers': PRICING_TIER_FIELDS,
  're-pricing.items': RE_PRICING_CARD_FIELDS,
  'testimonials.items': TESTIMONIAL_FIELDS,
  'project-overview.highlights': OVERVIEW_HIGHLIGHT_FIELDS,
  'project-overview.slides': OVERVIEW_SLIDE_FIELDS,
  'features.items': FEATURE_FIELDS,
  'footer.menuLinks': FOOTER_LINK_FIELDS,
  'footer.socialLinks': FOOTER_SOCIAL_FIELDS,
  'footer.linkColumns': FOOTER_COLUMN_FIELDS,
  ...ELEMENT_ITEM_FIELDS,
}

interface FieldDef {
  key: string
  label: string
  type: 'text' | 'textarea' | 'select' | 'array-strings' | 'array-items' | 'image' | 'icon' | 'form-select' | 'toggle' | 'nav-menu' | 'nav-lines' | 'link-lines' | 'number' | 'color'
  options?: string[]
  /** Toggle only: unset shows unticked (default is ticked when unset). */
  defaultOff?: boolean
}

/**
 * Named parts inside each list item, offered as "Style …" buttons next to
 * "Style this item". Keys must match the `subElementId(itemId, key)` the
 * block's renderer uses for that part.
 */
const ITEM_SUB_ELEMENTS: Partial<Record<string, Record<string, Array<{ key: string; label: string }>>>> = {
  ...ELEMENT_ITEM_SUB_ELEMENTS,
  features: { items: [{ key: 'icon', label: 'Icon' }, { key: 'bullet', label: 'Bullet' }, { key: 'title', label: 'Title' }, { key: 'description', label: 'Description' }, { key: 'image', label: 'Image' }] },
  faq: { items: [{ key: 'question', label: 'Question' }, { key: 'answer', label: 'Answer' }] },
  amenities: { items: [{ key: 'icon', label: 'Icon' }, { key: 'title', label: 'Title' }, { key: 'description', label: 'Description' }] },
  'project-banner': { stats: [{ key: 'value', label: 'Value' }, { key: 'label', label: 'Label' }] },
  'project-overview': {
    highlights: [{ key: 'icon', label: 'Icon' }, { key: 'title', label: 'Title' }, { key: 'description', label: 'Description' }],
    stats: [{ key: 'value', label: 'Value' }, { key: 'label', label: 'Label' }],
  },
  'property-details': { items: [{ key: 'label', label: 'Label' }, { key: 'value', label: 'Value' }] },
  'floor-plans': { items: [{ key: 'name', label: 'Name' }, { key: 'meta', label: 'Size' }, { key: 'price', label: 'Price' }] },
  'unit-config': {
    items: [
      { key: 'type', label: 'Type' },
      { key: 'title', label: 'Title' },
      { key: 'area', label: 'Area' },
      { key: 'price', label: 'Price' },
      { key: 'cta', label: 'Button' },
    ],
  },
  're-pricing': { items: [{ key: 'name', label: 'Name' }, { key: 'price', label: 'Price' }, { key: 'meta', label: 'Note' }, { key: 'description', label: 'Description' }, { key: 'cta', label: 'Button' }] },
  testimonials: { items: [{ key: 'quote', label: 'Quote' }, { key: 'name', label: 'Name' }, { key: 'role', label: 'Role' }, { key: 'avatar', label: 'Photo' }] },
  developer: { stats: [{ key: 'value', label: 'Value' }, { key: 'label', label: 'Label' }] },
  // "Icon" is the category pin in the advantages layout.
  location: { items: [{ key: 'icon', label: 'Icon' }, { key: 'title', label: 'Title' }, { key: 'meta', label: 'Meta' }] },
  'lead-form': { benefits: [{ key: 'title', label: 'Title' }, { key: 'description', label: 'Description' }] },
  gallery: { images: [{ key: 'image', label: 'Image' }, { key: 'caption', label: 'Caption' }, { key: 'meta', label: 'Meta' }] },
  'icon-box': { items: [{ key: 'icon', label: 'Icon' }, { key: 'title', label: 'Title' }, { key: 'description', label: 'Description' }] },
  accordion: { items: [{ key: 'title', label: 'Question' }, { key: 'content', label: 'Answer' }] },
  'video-gallery': { items: [{ key: 'title', label: 'Title' }] },
}

/** Item template keys whose default carries over to every newly added item. */
const ITEM_DEFAULT_KEYS = new Set(['cta', 'target'])

/**
 * Content-tab fields for one button whose colours live under `prefix` — the
 * naming `CtaButton` reads (`${prefix}Color`, `${prefix}TextColor`, …).
 */
function ctaFields(
  prefix: string,
  label: string,
  opts: { textKey?: string; url?: boolean } = {},
): FieldDef[] {
  const fields: FieldDef[] = []
  if (opts.textKey) fields.push({ key: opts.textKey, label: `${label} text`, type: 'text' })
  if (opts.url) {
    fields.push(
      { key: `${prefix}Url`, label: `${label} URL (a form URL, form/embed ID or #popup opens a popup form)`, type: 'text' },
      { key: `${prefix}Target`, label: `${label} link target`, type: 'select', options: ['_self', '_blank'] },
    )
  }
  fields.push(
    { key: `${prefix}Color`, label: `${label} background`, type: 'color' },
    { key: `${prefix}TextColor`, label: `${label} text color`, type: 'color' },
    { key: `${prefix}HoverColor`, label: `${label} hover background`, type: 'color' },
    { key: `${prefix}HoverTextColor`, label: `${label} hover text`, type: 'color' },
    { key: `${prefix}BorderColor`, label: `${label} border`, type: 'color' },
    { key: `${prefix}Radius`, label: `${label} radius (px)`, type: 'number' },
  )
  return fields
}

// `variants`: show that section only for these templates (omit = always shown).
const blockFields: Partial<Record<BlockType, { sections: { title: string; fields: FieldDef[]; variants?: string[] }[] }>> = {
  navbar: {
    sections: [
      {
        title: 'Content',
        fields: [
          { key: 'logo', label: 'Logo Text', type: 'text' },
          { key: 'logoImage', label: 'Logo', type: 'image' },
          { key: 'logoWidth', label: 'Logo Width (px)', type: 'number' },
          { key: 'logoHeight', label: 'Logo Height (px)', type: 'number' },
          { key: 'ctaText', label: 'CTA Button', type: 'text' },
          { key: 'ctaId', label: 'CTA section ID', type: 'text' },
          { key: 'ctaHref', label: 'CTA URL', type: 'text' },
          { key: 'ctaTarget', label: 'CTA link target', type: 'select', options: ['_self', '_blank'] },
          { key: 'ctaBorderColor', label: 'CTA Border Color', type: 'color' },
          { key: 'menuItems', label: 'Menu items', type: 'nav-menu' },
        ],
      },
      {
        title: 'Style',
        fields: [
          { key: 'variant', label: 'Variant', type: 'select', options: ['default', 'centered', 'static'] },
          { key: 'sticky', label: 'Sticky header', type: 'toggle' },
          { key: 'ctaButtonColor', label: 'CTA Button Color', type: 'color' },
          { key: 'ctaTextColor', label: 'CTA Text Color', type: 'color' },
          { key: 'ctaHoverColor', label: 'CTA Hover Color', type: 'color' },
          { key: 'ctaHoverTextColor', label: 'CTA Hover Text Color', type: 'color' },
          { key: 'ctaRadius', label: 'CTA Corner Radius (px)', type: 'number' },
        ],
      },
    ],
  },
  hero: {
    sections: [
      {
        title: 'Layout',
        fields: [
          { key: 'contentWidth', label: 'Content Width (default: boxed)', type: 'select', options: ['boxed', 'full'] },
          { key: 'gap', label: 'Gap', type: 'text' },
        ],
      },
      {
        title: 'Content',
        fields: [
          { key: 'badge', label: 'Badge', type: 'text' },
          { key: 'badgeColor', label: 'Tag / Badge Color', type: 'color' },
          { key: 'badgeBg', label: 'Tag / Badge Background', type: 'color' },
          { key: 'headline', label: 'Headline', type: 'text' },
          { key: 'subheadline', label: 'Subheadline', type: 'textarea' },
          { key: 'primaryCta', label: 'Primary CTA', type: 'text' },
          { key: 'primaryCtaUrl', label: 'Primary CTA URL', type: 'text' },
          { key: 'primaryCtaTarget', label: 'Primary CTA link target', type: 'select', options: ['_self', '_blank'] },
          { key: 'primaryCtaColor', label: 'Primary CTA background', type: 'color' },
          { key: 'primaryCtaTextColor', label: 'Primary CTA text color', type: 'color' },
          { key: 'primaryCtaHoverColor', label: 'Primary CTA hover background', type: 'color' },
          { key: 'primaryCtaHoverTextColor', label: 'Primary CTA hover text', type: 'color' },
          { key: 'primaryCtaBorderColor', label: 'Primary CTA border', type: 'color' },
          { key: 'primaryCtaRadius', label: 'Primary CTA radius (px)', type: 'number' },
          { key: 'secondaryCta', label: 'Secondary CTA', type: 'text' },
          { key: 'secondaryCtaUrl', label: 'Secondary CTA URL', type: 'text' },
          { key: 'secondaryCtaTarget', label: 'Secondary CTA link target', type: 'select', options: ['_self', '_blank'] },
          { key: 'secondaryCtaColor', label: 'Secondary CTA background', type: 'color' },
          { key: 'secondaryCtaTextColor', label: 'Secondary CTA text color', type: 'color' },
          { key: 'secondaryCtaHoverColor', label: 'Secondary CTA hover background', type: 'color' },
          { key: 'secondaryCtaHoverTextColor', label: 'Secondary CTA hover text', type: 'color' },
          { key: 'secondaryCtaBorderColor', label: 'Secondary CTA border', type: 'color' },
          { key: 'secondaryCtaRadius', label: 'Secondary CTA radius (px)', type: 'number' },
          { key: 'heroImage', label: 'Hero image', type: 'image' },
        ],
      },
      {
        title: 'Style',
        fields: [
          { key: 'variant', label: 'Variant', type: 'select', options: ['centered', 'split', 'gradient', 'minimal'] },
        ],
      },
    ],
  },
  features: {
    sections: [
      {
        title: 'Content',
        fields: [
          { key: 'label', label: 'Section Label', type: 'text' },
          { key: 'title', label: 'Title', type: 'text' },
          { key: 'subtitle', label: 'Subtitle', type: 'text' },
          { key: 'image', label: 'Section image', type: 'image' },
          { key: 'anchor', label: 'Section ID (menu scroll)', type: 'text' },
        ],
      },
      {
        title: 'Items',
        fields: [
          { key: 'items', label: 'Feature Cards', type: 'array-items' },
        ],
      },
      {
        title: 'Button',
        fields: [
          { key: 'ctaText', label: 'Button text (empty hides it)', type: 'text' },
          { key: 'ctaUrl', label: 'Button URL', type: 'text' },
          { key: 'ctaTarget', label: 'Button link target', type: 'select', options: ['_self', '_blank'] },
        ],
      },
      {
        title: 'Style',
        fields: [
          { key: 'variant', label: 'Variant', type: 'select', options: ['grid', 'list', 'alternating'] },
          // List template only. 'icons' keeps the icon boxes.
          { key: 'bulletStyle', label: 'List bullets (list template)', type: 'select', options: ['icons', 'arrow', 'check', 'dot', 'number', 'pin', 'none'] },
        ],
      },
    ],
  },
  pricing: {
    sections: [
      {
        title: 'Content',
        fields: [
          { key: 'title', label: 'Title', type: 'text' },
          { key: 'subtitle', label: 'Subtitle', type: 'text' },
          { key: 'tiers', label: 'Pricing tiers', type: 'array-items' },
        ],
      },
      {
        title: 'Style',
        fields: [
          { key: 'variant', label: 'Variant', type: 'select', options: ['simple', 'comparison'] },
          { key: 'priceColor', label: 'Price Color', type: 'color' },
        ],
      },
    ],
  },
  cta: {
    sections: [
      {
        title: 'Content',
        fields: [
          { key: 'headline', label: 'Headline', type: 'text' },
          { key: 'subheadline', label: 'Subheadline', type: 'text' },
          { key: 'badge', label: 'Badge (optional)', type: 'text' },
          { key: 'image', label: 'Featured Image', type: 'image' },
          { key: 'bgImage', label: 'Background Image', type: 'image' },
        ],
      },
      {
        title: 'Style & Colors',
        fields: [
          { key: 'variant', label: 'Variant', type: 'select', options: ['simple', 'split', 'booking', 'banner', 'strip', 'card'] },
          { key: 'bgColor', label: 'Background Color', type: 'color' },
        ],
      },
      {
        title: 'Primary Button',
        fields: [
          ...ctaFields('button', 'Button', { textKey: 'buttonText', url: true }),
          { key: 'popupId', label: 'Popup ID (opens a popup instead of the URL)', type: 'text' },
        ],
      },
      { title: 'Secondary Button', fields: ctaFields('secondaryButton', 'Secondary button', { textKey: 'secondaryButtonText', url: true }) },
    ],
  },
  footer: {
    // Every template shows each field below once it has a value.
    sections: [
      { title: 'Layout', fields: [
        { key: 'variant', label: 'Template', type: 'select', options: ['simple', 'multi-column', 'minimal', 'premium', 'contact', 'disclaimer'] },
      ]},
      // Only the "disclaimer" template uses these; hidden for the others.
      { title: 'Disclaimer Footer', variants: ['disclaimer'], fields: [
        { key: 'leftLogoImage', label: 'Left logo (optional)', type: 'image' },
        { key: 'rightLogoImage', label: 'Right logo (optional)', type: 'image' },
        { key: 'qrImage', label: 'QR code image', type: 'image' },
        { key: 'reraText', label: 'RERA number line (clear to hide)', type: 'text' },
        { key: 'disclaimer', label: 'Disclaimer text (clear to hide)', type: 'textarea' },
      ]},
      { title: 'Brand', fields: [
        { key: 'logoImage', label: 'Logo', type: 'image' },
        { key: 'logo', label: 'Logo text', type: 'text' },
        { key: 'tagline', label: 'Tagline (clear to hide)', type: 'textarea' },
      ]},
      { title: 'Contact', fields: [
        { key: 'address', label: 'Address', type: 'textarea' },
        { key: 'phone', label: 'Phone', type: 'text' },
        { key: 'email', label: 'Email', type: 'text' },
      ]},
      { title: 'Bottom Bar', fields: [
        { key: 'copyright', label: 'Copyright', type: 'textarea' },
      ]},
      { title: 'Menu & Social Links', fields: [
        { key: 'menuLinks', label: 'Menu links', type: 'array-items' },
        { key: 'linkColumns', label: 'Link columns (multi-column, premium, contact)', type: 'array-items' },
        { key: 'socialLinks', label: 'Social links', type: 'array-items' },
      ]},
    ],
  },
  testimonials: {
    sections: [
      { title: 'Layout', fields: [
        { key: 'variant', label: 'Template', type: 'select', options: ['cards', 'carousel', 'spotlight', 'band'] },
      ]},
      {
        title: 'Content',
        fields: [
          { key: 'title', label: 'Title', type: 'text' },
          { key: 'subtitle', label: 'Subtitle', type: 'text' },
          { key: 'items', label: 'Testimonials', type: 'array-items' },
          { key: 'anchor', label: 'Section ID (menu scroll)', type: 'text' },
        ],
      },
    ],
  },
  stats: {
    sections: [
      {
        title: 'Content',
        fields: [
          { key: 'title', label: 'Title', type: 'text' },
          { key: 'items', label: 'Stats', type: 'array-items' },
        ],
      },
      {
        title: 'Style',
        fields: [
          { key: 'variant', label: 'Variant', type: 'select', options: ['grid', 'bar', 'counter'] },
        ],
      },
    ],
  },
  faq: {
    sections: [
      {
        title: 'Content',
        fields: [
          { key: 'title', label: 'Title', type: 'text' },
          { key: 'subtitle', label: 'Subtitle', type: 'text' },
          { key: 'items', label: 'Questions', type: 'array-items' },
        ],
      },
    ],
  },
  team: {
    sections: [
      {
        title: 'Content',
        fields: [
          { key: 'title', label: 'Title', type: 'text' },
          { key: 'subtitle', label: 'Subtitle', type: 'text' },
          { key: 'members', label: 'Members', type: 'array-items' },
        ],
      },
    ],
  },
  contact: {
    sections: [{ title: 'Form', fields: [
      { key: 'title', label: 'Title', type: 'text' },
      { key: 'subtitle', label: 'Subtitle', type: 'text' },
      { key: 'formId', label: 'Form (Form Builder)', type: 'form-select' },
      { key: 'anchor', label: 'Section ID (menu scroll)', type: 'text' },
    ]}],
  },
  newsletter: {
    sections: [{ title: 'Form', fields: [
      { key: 'showIcon', label: 'Show icon', type: 'toggle' },
      { key: 'icon', label: 'Icon / logo (default: envelope)', type: 'icon' },
      { key: 'title', label: 'Title', type: 'text' },
      { key: 'subtitle', label: 'Subtitle', type: 'text' },
      { key: 'formId', label: 'Form (Form Builder)', type: 'form-select' },
      { key: 'anchor', label: 'Section ID (menu scroll)', type: 'text' },
    ]}],
  },
  logocloud: {
    sections: [
      {
        title: 'Content',
        fields: [
          { key: 'title', label: 'Title', type: 'text' },
          { key: 'logos', label: 'Logos', type: 'array-strings' },
        ],
      },
    ],
  },
  content: {
    sections: [
      {
        title: 'Content',
        fields: [
          { key: 'body', label: 'Body', type: 'textarea' },
        ],
      },
      {
        title: 'Style',
        fields: [
          { key: 'variant', label: 'Variant', type: 'select', options: ['prose', 'columns', 'highlight'] },
        ],
      },
    ],
  },
  image: {
    sections: [
      {
        title: 'Content',
        fields: [
          { key: 'src', label: 'Image', type: 'image' },
          { key: 'alt', label: 'Alt Text', type: 'text' },
          { key: 'title', label: 'Title', type: 'text' },
          { key: 'subtitle', label: 'Subtitle', type: 'text' },
          { key: 'imageSide', label: 'Image Side', type: 'select', options: ['left', 'right'] },
        ],
      },
      {
        title: 'Grid Images',
        fields: [
          { key: 'images', label: 'Images', type: 'array-items' },
        ],
      },
      {
        title: 'Style',
        fields: [
          { key: 'variant', label: 'Variant', type: 'select', options: ['hero-image', 'side-by-side', 'grid'] },
        ],
      },
    ],
  },
  video: {
    sections: [
      {
        title: 'Content',
        fields: [
          { key: 'url', label: 'Video URL', type: 'text' },
          { key: 'title', label: 'Title', type: 'text' },
          { key: 'borderColor', label: 'Frame border color', type: 'color' },
        ],
      },
      {
        title: 'Style',
        fields: [
          { key: 'variant', label: 'Platform', type: 'select', options: ['youtube', 'vimeo'] },
        ],
      },
    ],
  },
  gallery: {
    sections: [
      {
        title: 'Content',
        fields: [
          { key: 'label', label: 'Section label', type: 'text' },
          { key: 'title', label: 'Title', type: 'text' },
          { key: 'subtitle', label: 'Subtitle', type: 'text' },
          { key: 'images', label: 'Images', type: 'array-items' },
          { key: 'anchor', label: 'Section ID (menu scroll)', type: 'text' },
        ],
      },
      {
        title: 'Style',
        fields: [
          { key: 'variant', label: 'Variant', type: 'select', options: ['grid', 'masonry', 'strip', 'lifestyle'] },
          { key: 'imageHeight', label: 'Image height (px)', type: 'number' },
        ],
      },
    ],
  },
  divider: {
    sections: [
      {
        title: 'Style',
        fields: [
          { key: 'variant', label: 'Variant', type: 'select', options: ['line', 'space', 'dots'] },
          { key: 'width', label: 'Width', type: 'select', options: ['full', 'centered', 'narrow'] },
          { key: 'height', label: 'Height (px)', type: 'text' },
          { key: 'color', label: 'Line color', type: 'color' },
          { key: 'thickness', label: 'Line thickness (px)', type: 'number' },
          { key: 'lineStyle', label: 'Line style', type: 'select', options: ['solid', 'dashed', 'dotted'] },
        ],
      },
    ],
  },
  banner: {
    sections: [
      {
        title: 'Content',
        fields: [
          { key: 'text', label: 'Text', type: 'text' },
          { key: 'linkText', label: 'Link Text', type: 'text' },
          { key: 'linkUrl', label: 'Link URL', type: 'text' },
        ],
      },
      {
        title: 'Style',
        fields: [
          { key: 'variant', label: 'Variant', type: 'select', options: ['ribbon', 'bar'] },
        ],
      },
    ],
  },
  'project-banner': {
    sections: [
      { title: 'Layout', fields: [
        { key: 'variant', label: 'Template', type: 'select', options: ['split-form', 'overlay', 'centered', 'stats', 'editorial', 'framed', 'asymmetric', 'info-bar', 'framed-center', 'split-curve'] },
        { key: 'contentWidth', label: 'Content Width (default: boxed)', type: 'select', options: ['boxed', 'full'] },
        { key: 'gap', label: 'Gap', type: 'text' },
      ]},
      { title: 'Content', fields: [
        { key: 'badge', label: 'Badge', type: 'text' },
        { key: 'badgeColor', label: 'Tag / Badge Color', type: 'color' },
        { key: 'badgeBg', label: 'Tag / Badge Background', type: 'color' },
        { key: 'headline', label: 'Headline', type: 'text' },
        { key: 'location', label: 'Location', type: 'text' },
        { key: 'price', label: 'Price', type: 'text' },
          { key: 'description', label: 'Description', type: 'textarea' },
          { key: 'image', label: 'Cover image', type: 'image' },
          { key: 'stats', label: 'Stats', type: 'array-items' },
          { key: 'formId', label: 'Form (Form Builder)', type: 'form-select' },
          { key: 'formTitle', label: 'Form card title', type: 'text' },
          { key: 'formSubtitle', label: 'Form card subtitle', type: 'text' },
          { key: 'anchor', label: 'Section ID (menu scroll)', type: 'text' },
      ]},
      { title: 'Primary CTA', fields: ctaFields('primaryCta', 'Primary CTA', { textKey: 'primaryCta', url: true }) },
      { title: 'Secondary CTA', fields: [
        ...ctaFields('secondaryCta', 'Secondary CTA', { textKey: 'secondaryCta', url: true }),
        { key: 'popupId', label: 'Brochure popup ID (overrides URL)', type: 'text' },
        { key: 'pdfUrl', label: 'Brochure PDF URL', type: 'text' },
      ]},
    ],
  },
  'project-overview': {
    sections: [{ title: 'Layout', fields: [
      { key: 'variant', label: 'Template', type: 'select', options: ['split', 'centered', 'cards', 'timeline'] },
    ]}, { title: 'Content', fields: [
      { key: 'title', label: 'Title', type: 'text' },
      { key: 'subtitle', label: 'Subtitle', type: 'text' },
      { key: 'body', label: 'Body', type: 'textarea' },
      { key: 'image', label: 'Image', type: 'image' },
      { key: 'highlights', label: 'Highlights', type: 'array-items' },
      { key: 'stats', label: 'Stats', type: 'array-items' },
      { key: 'imagePosition', label: 'Image side', type: 'select', options: ['left', 'right'] },
      { key: 'anchor', label: 'Section ID (menu scroll)', type: 'text' },
    ]}, { title: 'Image Slider (centered template)', fields: [
      // The main Image plus these rotate automatically when 2+ are set.
      { key: 'slides', label: 'Slider images', type: 'array-items' },
      { key: 'slideInterval', label: 'Seconds per image (default 4)', type: 'number' },
    ]}, { title: 'CTA Button', fields: [
      ...ctaFields('cta', 'CTA', { textKey: 'ctaText', url: true }),
      { key: 'ctaAnchor', label: 'CTA section ID (when no URL)', type: 'text' },
    ]}],
  },
  'property-details': {
    sections: [{ title: 'Layout', fields: [
      { key: 'variant', label: 'Template', type: 'select', options: ['grid', 'table', 'two-column', 'checklist'] },
      // Grid template only: where a row with fewer cards than columns sits.
      { key: 'cardsAlign', label: 'Card alignment (grid)', type: 'select', options: ['left', 'center', 'right'] },
    ]}, { title: 'Content', fields: [
      { key: 'title', label: 'Title', type: 'text' },
      { key: 'subtitle', label: 'Subtitle', type: 'text' },
      { key: 'items', label: 'Highlights', type: 'array-items' },
      { key: 'type', label: 'Type', type: 'text' },
      { key: 'status', label: 'Status', type: 'text' },
      { key: 'possession', label: 'Possession', type: 'text' },
      { key: 'rera', label: 'RERA', type: 'text' },
      { key: 'anchor', label: 'Section ID (menu scroll)', type: 'text' },
    ]}],
  },
  amenities: {
    sections: [{ title: 'Layout', fields: [
      { key: 'variant', label: 'Template', type: 'select', options: ['grid', 'chips', 'icon-grid', 'featured', 'mosaic'] },
      { key: 'cardBg', label: 'Card Background Color', type: 'color' },
    ]}, { title: 'Content', fields: [
      { key: 'title', label: 'Title', type: 'text' },
      { key: 'subtitle', label: 'Subtitle', type: 'text' },
      { key: 'items', label: 'Amenities', type: 'array-items' },
      { key: 'anchor', label: 'Section ID (menu scroll)', type: 'text' },
    ]}, { title: 'CTA Button', fields: [
      ...ctaFields('cta', 'CTA', { textKey: 'ctaText', url: true }),
      { key: 'ctaAnchor', label: 'CTA section ID (when no URL)', type: 'text' },
    ]}],
  },
  'floor-plans': {
    sections: [
      { title: 'Layout', fields: [
        { key: 'variant', label: 'Template', type: 'select', options: ['cards', 'list', 'showcase'] },
      ]},
      { title: 'Plans', fields: [
        { key: 'title', label: 'Title', type: 'text' },
        { key: 'subtitle', label: 'Subtitle', type: 'text' },
        { key: 'items', label: 'Floor plans', type: 'array-items' },
        { key: 'anchor', label: 'Section ID (menu scroll)', type: 'text' },
      ]},
      { title: 'Form gate', fields: [
        { key: 'gateEnabled', label: 'Require form to unlock', type: 'toggle' },
        { key: 'formId', label: 'Unlock form (Form Builder)', type: 'form-select' },
        { key: 'popupId', label: 'Popup ID (optional)', type: 'text' },
      ]},
    ],
  },
  'unit-config': {
    sections: [{ title: 'Units', fields: [
      { key: 'variant', label: 'Template', type: 'select', options: ['cards', 'listings', 'table'] },
      { key: 'title', label: 'Title', type: 'text' },
      { key: 'subtitle', label: 'Subtitle', type: 'text' },
      { key: 'items', label: 'Configurations', type: 'array-items' },
      { key: 'anchor', label: 'Section ID (menu scroll)', type: 'text' },
    ] }, { title: 'Card Button', fields: [
      { key: 'ctaText', label: 'Default button text (cards without their own)', type: 'text' },
      { key: 'ctaAlign', label: 'Button alignment', type: 'select', options: ['full', 'left', 'center', 'right'] },
      { key: 'ctaUrl', label: 'Button URL', type: 'text' },
      { key: 'ctaTarget', label: 'Button link target', type: 'select', options: ['_self', '_blank'] },
      { key: 'ctaAnchor', label: 'Section ID to scroll to (when no URL)', type: 'text' },
      ...ctaFields('cta', 'Button'),
    ] }],
  },
  're-pricing': {
    sections: [{ title: 'Layout', fields: [
      { key: 'variant', label: 'Template', type: 'select', options: ['cards', 'simple', 'comparison', 'banner'] },
    ]}, { title: 'Content', fields: [
      { key: 'title', label: 'Title', type: 'text' },
      { key: 'subtitle', label: 'Subtitle', type: 'text' },
      { key: 'startingLabel', label: 'Starting price label (e.g. "Starting from")', type: 'text' },
      { key: 'startingPrice', label: 'Starting price', type: 'text' },
      { key: 'priceColor', label: 'Starting price color', type: 'color' },
      { key: 'items', label: 'Price cards', type: 'array-items' },
      { key: 'cardPriceColor', label: 'Card price color (all cards)', type: 'color' },
      { key: 'disclaimer', label: 'Disclaimer', type: 'text' },
      { key: 'anchor', label: 'Section ID (menu scroll)', type: 'text' },
    ]}, { title: 'Section CTA Button', fields: [
      ...ctaFields('cta', 'CTA', { textKey: 'ctaText', url: true }),
    ]}, { title: 'Card Buttons', fields: [
      ...ctaFields('cardCta', 'Card button'),
    ]}],
  },
  offers: {
    sections: [{ title: 'Offers', fields: [
      { key: 'items', label: 'Offers', type: 'array-items' },
      { key: 'anchor', label: 'Section ID (menu scroll)', type: 'text' },
    ]}],
  },
  location: {
      sections: [{ title: 'Layout', fields: [
        { key: 'variant', label: 'Template', type: 'select', options: ['split-map', 'list', 'map-only', 'cards', 'editorial', 'advantages'] },
        // Bullet before each nearby place; the location pin by default.
        { key: 'bulletStyle', label: 'Nearby bullet', type: 'select', options: ['pin', 'arrow', 'check', 'dot', 'number', 'none'] },
      ]}, { title: 'Content', fields: [
        { key: 'title', label: 'Title', type: 'text' },
        { key: 'subtitle', label: 'Subheading', type: 'text' },
        { key: 'address', label: 'Address', type: 'text' },
        { key: 'image', label: 'Image', type: 'image' },
        { key: 'embedUrl', label: 'Google Maps link (place link, embed code, address or lat,lng)', type: 'text' },
        { key: 'items', label: 'Nearby', type: 'array-items' },
        { key: 'anchor', label: 'Section ID (menu scroll)', type: 'text' },
      ]}, { title: 'CTA Button', fields: ctaFields('cta', 'CTA', { textKey: 'ctaText', url: true }) },
      // Optional second button beside the first; empty text hides it.
      { title: 'Second Button', fields: ctaFields('secondaryCta', 'Second button', { textKey: 'secondaryCtaText', url: true }) }],
    },
  'google-maps': {
    sections: [{ title: 'Layout', fields: [
      { key: 'showMap', label: 'Show map', type: 'toggle' },
      { key: 'mapHeight', label: 'Map height (px)', type: 'number' },
    ]}, { title: 'Map', fields: [
      { key: 'title', label: 'Title', type: 'text' },
      { key: 'subtitle', label: 'Subtitle', type: 'text' },
      { key: 'embedUrl', label: 'Google Maps link', type: 'text' },
      { key: 'anchor', label: 'Section ID (menu scroll)', type: 'text' },
    ]}],
  },
  developer: {
    sections: [{ title: 'Layout', fields: [
      { key: 'variant', label: 'Template', type: 'select', options: ['default', 'split', 'stats', 'band'] },
    ]}, { title: 'Content', fields: [
      { key: 'title', label: 'Title', type: 'text' },
      { key: 'name', label: 'Developer name', type: 'text' },
      { key: 'body', label: 'About', type: 'textarea' },
      { key: 'image', label: 'Image', type: 'image' },
      { key: 'logo', label: 'Logo', type: 'image' },
      { key: 'stats', label: 'Stats', type: 'array-items' },
      { key: 'anchor', label: 'Section ID (menu scroll)', type: 'text' },
    ]}],
  },
  'lead-form': {
    sections: [{ title: 'Layout', fields: [
      { key: 'variant', label: 'Template', type: 'select', options: ['card', 'split', 'inline', 'default'] },
    ]}, { title: 'Form', fields: [
      { key: 'title', label: 'Title', type: 'text' },
      { key: 'subtitle', label: 'Subtitle', type: 'text' },
      // Shown directly under the title; empty hides it.
      { key: 'description', label: 'Description (under the title)', type: 'textarea' },
      { key: 'image', label: 'Side image (split)', type: 'image' },
      { key: 'benefits', label: 'Benefits (split)', type: 'array-items' },
      { key: 'formId', label: 'Form (Form Builder)', type: 'form-select' },
      // Shown as small text under the form; empty hides it.
      { key: 'consent', label: 'Consent text (under the form)', type: 'textarea' },
      { key: 'anchor', label: 'Section ID (menu scroll)', type: 'text' },
    ]}],
  },
  'download-brochure': {
    sections: [{ title: 'Layout', fields: [
      { key: 'variant', label: 'Template', type: 'select', options: ['split', 'card', 'banner', 'minimal'] },
    ]}, { title: 'Brochure', fields: [
      { key: 'title', label: 'Title', type: 'text' },
      { key: 'subtitle', label: 'Subtitle', type: 'text' },
      { key: 'image', label: 'Preview image', type: 'image' },
      { key: 'pdfUrl', label: 'PDF URL', type: 'text' },
      { key: 'formId', label: 'Unlock form (Form Builder)', type: 'form-select' },
      { key: 'popupId', label: 'Popup ID (optional)', type: 'text' },
      { key: 'anchor', label: 'Section ID (menu scroll)', type: 'text' },
    ]}, { title: 'Button', fields: [
      { key: 'buttonText', label: 'Button text (clear to hide the button)', type: 'text' },
      { key: 'unlockedButtonText', label: 'Button text after unlock', type: 'text' },
      ...ctaFields('button', 'Button'),
    ]}],
  },
  'site-visit': {
    sections: [{ title: 'Form', fields: [
      { key: 'title', label: 'Title', type: 'text' },
      { key: 'subtitle', label: 'Subtitle', type: 'text' },
      { key: 'formId', label: 'Form (Form Builder)', type: 'form-select' },
      { key: 'anchor', label: 'Section ID (menu scroll)', type: 'text' },
    ]}],
  },
  'custom-section': {
    sections: [{ title: 'Content', fields: [
      { key: 'title', label: 'Title', type: 'text' },
      { key: 'body', label: 'Body', type: 'textarea' },
    ]}],
  },
  slider: {
    sections: [
      { title: 'Content', fields: [
        { key: 'images', label: 'Images', type: 'array-items' },
      ]},
      { title: 'Settings', fields: [
        { key: 'height', label: 'Height', type: 'text' },
        { key: 'autoPlay', label: 'Auto-play', type: 'select', options: ['true', 'false'] },
        { key: 'interval', label: 'Interval (ms)', type: 'text' },
        { key: 'showDots', label: 'Show Dots', type: 'select', options: ['true', 'false'] },
        { key: 'showArrows', label: 'Show Arrows', type: 'select', options: ['true', 'false'] },
      ]},
    ],
  },
  tabs: {
    sections: [
      { title: 'Content', fields: [
        { key: 'title', label: 'Title', type: 'text' },
        { key: 'items', label: 'Tab Items', type: 'array-items' },
      ]},
    ],
  },
  countdown: {
    sections: [
      { title: 'Content', fields: [
        { key: 'title', label: 'Title', type: 'text' },
        { key: 'targetDate', label: 'End date & time (e.g. 2026-12-31T18:00)', type: 'text' },
        { key: 'expiredText', label: 'Expired Text', type: 'text' },
      ]},
      { title: 'Display', fields: [
        { key: 'showDays', label: 'Show Days', type: 'select', options: ['true', 'false'] },
        { key: 'showHours', label: 'Show Hours', type: 'select', options: ['true', 'false'] },
        { key: 'showMinutes', label: 'Show Minutes', type: 'select', options: ['true', 'false'] },
        { key: 'showSeconds', label: 'Show Seconds', type: 'select', options: ['true', 'false'] },
      ]},
    ],
  },
  'social-icons': {
    sections: [
      { title: 'Content', fields: [
        { key: 'title', label: 'Title', type: 'text' },
        { key: 'icons', label: 'Icons', type: 'array-items' },
      ]},
      { title: 'Style', fields: [
        { key: 'style', label: 'Shape', type: 'select', options: ['rounded', 'circle', 'square'] },
        { key: 'size', label: 'Size', type: 'select', options: ['sm', 'md', 'lg'] },
      ]},
    ],
  },
  icon: {
    sections: [
      { title: 'Content', fields: [
        { key: 'icon', label: 'Icon', type: 'icon' },
        { key: 'label', label: 'Label', type: 'text' },
        { key: 'link', label: 'Link URL', type: 'text' },
        { key: 'target', label: 'Link target', type: 'select', options: ['_self', '_blank'] },
      ]},
      { title: 'Style', fields: [
        { key: 'width', label: 'Width (px)', type: 'number' },
        { key: 'height', label: 'Height (px)', type: 'number' },
        { key: 'color', label: 'Icon Color', type: 'color' },
        { key: 'backgroundColor', label: 'Background Color', type: 'color' },
        { key: 'align', label: 'Alignment', type: 'select', options: ['left', 'center', 'right'] },
      ]},
    ],
  },
  spacer: {
    sections: [
      { title: 'Settings', fields: [
        { key: 'height', label: 'Height', type: 'text' },
        { key: 'backgroundColor', label: 'Background Color', type: 'color' },
      ]},
    ],
  },
  'html-code': {
    sections: [
      { title: 'Content', fields: [
        { key: 'code', label: 'HTML Code', type: 'textarea' },
      ]},
    ],
  },
  anchor: {
    sections: [
      { title: 'Settings', fields: [
        { key: 'anchorId', label: 'Anchor ID', type: 'text' },
      ]},
    ],
  },
  columns: {
    sections: [
      { title: 'Layout', fields: [
        // boxed (default): centred, max ~1150px with side padding.
        // full: edge to edge, no side padding (add it in Style if needed).
        { key: 'contentWidth', label: 'Content Width (default: boxed)', type: 'select', options: ['boxed', 'full'] },
        { key: 'gap', label: 'Gap', type: 'text' },
        { key: 'htmlTag', label: 'HTML Tag', type: 'select', options: ['div', 'section', 'article', 'main', 'aside', 'header', 'footer', 'nav'] },
      ]},
    ],
  },
  'construction-status': {
    sections: [
      { title: 'Content', fields: [
        { key: 'title', label: 'Title', type: 'text' },
        { key: 'items', label: 'Milestones', type: 'array-items' },
      ]},
    ],
  },
  'project-highlights': {
    sections: [
      { title: 'Content', fields: [
        { key: 'title', label: 'Title', type: 'text' },
        { key: 'subtitle', label: 'Subtitle', type: 'text' },
        { key: 'items', label: 'Highlights', type: 'array-items' },
      ]},
    ],
  },
  heading: {
    sections: [{ title: 'Content', fields: [
      { key: 'text', label: 'Heading', type: 'text' },
      { key: 'tag', label: 'HTML Tag', type: 'select', options: ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'] },
      { key: 'url', label: 'Link', type: 'text' },
    ]}],
  },
  text: {
    sections: [{ title: 'Content', fields: [
      { key: 'body', label: 'Text', type: 'textarea' },
      { key: 'image', label: 'Image', type: 'image' },
      { key: 'imageAlt', label: 'Image alt text', type: 'text' },
      { key: 'imagePosition', label: 'Image position', type: 'select', options: ['top', 'bottom', 'left', 'right'] },
    ]}],
  },
  'image-box': {
    sections: [{ title: 'Content', fields: [
      { key: 'image', label: 'Image', type: 'image' },
      { key: 'title', label: 'Title', type: 'text' },
      { key: 'description', label: 'Description', type: 'textarea' },
    ]}],
  },
  'property-search': {
    sections: [{ title: 'Content', fields: [
      { key: 'placeholder', label: 'Placeholder', type: 'text' },
      { key: 'buttonText', label: 'Button', type: 'text' },
    ]}],
  },
  'property-filters': {
    sections: [{ title: 'Content', fields: [
      { key: 'title', label: 'Title', type: 'text' },
      { key: 'items', label: 'Filters', type: 'array-items' },
    ]}],
  },
  'emi-calculator': {
    sections: [{ title: 'Defaults', fields: [
      { key: 'title', label: 'Title', type: 'text' },
      { key: 'principal', label: 'Loan amount', type: 'text' },
      { key: 'rate', label: 'Interest rate', type: 'text' },
      { key: 'years', label: 'Tenure (years)', type: 'text' },
    ]}],
  },
  'payment-plan': {
    sections: [{ title: 'Content', fields: [
      { key: 'title', label: 'Title', type: 'text' },
      { key: 'items', label: 'Milestones', type: 'array-items' },
    ]}],
  },
  'icon-box': {
    sections: [
      {
        title: 'Content',
        fields: [
          { key: 'items', label: 'Icon Boxes', type: 'array-items' },
          { key: 'title', label: 'Title', type: 'text' },
          { key: 'description', label: 'Description', type: 'textarea' },
          { key: 'icon', label: 'Icon / Icon Image', type: 'icon' },
        ],
      },
      {
        title: 'Style & Colors',
        fields: [
          { key: 'variant', label: 'Variant', type: 'select', options: ['card', 'horizontal', 'minimal', 'centered'] },
          { key: 'iconColor', label: 'Icon Color', type: 'color' },
          { key: 'iconBg', label: 'Icon Background Color', type: 'color' },
          { key: 'cardBg', label: 'Card Color', type: 'color' },
          { key: 'textColor', label: 'Title Color', type: 'color' },
        ],
      },
    ],
  },
  button: {
    sections: [
      {
        title: 'Content',
        fields: [
          { key: 'label', label: 'Button Text', type: 'text' },
          { key: 'url', label: 'Button URL', type: 'text' },
        ],
      },
      {
        title: 'Style & Colors',
        fields: [
          { key: 'variant', label: 'Variant', type: 'select', options: ['solid', 'outline', 'pill', 'glass'] },
          { key: 'align', label: 'Alignment (Style tab alignment overrides)', type: 'select', options: ['center', 'left', 'right'] },
          { key: 'buttonColor', label: 'Button Color', type: 'color' },
          { key: 'textColor', label: 'Text Color', type: 'color' },
          { key: 'borderColor', label: 'Border Color', type: 'color' },
          { key: 'hoverColor', label: 'Hover Background', type: 'color' },
          { key: 'hoverTextColor', label: 'Hover Text Color', type: 'color' },
          { key: 'radius', label: 'Corner Radius (px)', type: 'number' },
          { key: 'target', label: 'Link target', type: 'select', options: ['_self', '_blank'] },
          { key: 'bgImage', label: 'Section Background Image', type: 'image' },
        ],
      },
    ],
  },
  // --- Elementor-style elements (components/openpage/blocks/elements) ---
  'icon-list': {
    sections: [
      { title: 'Content', fields: [
        { key: 'items', label: 'List items', type: 'array-items' },
        { key: 'icon', label: 'Default icon (when an item has none)', type: 'icon' },
      ]},
      { title: 'Layout', fields: [
        { key: 'layout', label: 'Layout', type: 'select', options: ['vertical', 'inline'] },
        { key: 'align', label: 'Alignment', type: 'select', options: ['left', 'center', 'right'] },
        { key: 'divider', label: 'Divider between items (vertical)', type: 'toggle' },
      ]},
      { title: 'Style', fields: [
        { key: 'iconSize', label: 'Icon size (px)', type: 'number' },
        { key: 'iconColor', label: 'Icon colour', type: 'color' },
        { key: 'textColor', label: 'Text colour', type: 'color' },
      ]},
    ],
  },
  alert: {
    sections: [
      { title: 'Content', fields: [
        { key: 'alertType', label: 'Type', type: 'select', options: ['info', 'success', 'warning', 'danger'] },
        { key: 'title', label: 'Title', type: 'text' },
        { key: 'description', label: 'Description', type: 'textarea' },
        { key: 'icon', label: 'Custom icon (optional)', type: 'icon' },
        { key: 'showIcon', label: 'Show icon', type: 'toggle' },
        { key: 'dismissible', label: 'Visitors can close it', type: 'toggle' },
      ]},
      { title: 'Style', fields: [
        { key: 'bgColor', label: 'Background colour', type: 'color' },
        { key: 'borderColor', label: 'Border colour', type: 'color' },
      ]},
    ],
  },
  'animated-headline': {
    sections: [
      { title: 'Content', fields: [
        { key: 'before', label: 'Before text', type: 'text' },
        { key: 'words', label: 'Animated words', type: 'array-strings' },
        { key: 'after', label: 'After text', type: 'text' },
        { key: 'tag', label: 'HTML tag', type: 'select', options: ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p'] },
      ]},
      { title: 'Animation', fields: [
        { key: 'animation', label: 'Animation', type: 'select', options: ['typing', 'fade', 'slide', 'highlight'] },
        { key: 'duration', label: 'Time per word (ms)', type: 'number' },
      ]},
      { title: 'Style', fields: [
        { key: 'align', label: 'Alignment', type: 'select', options: ['center', 'left', 'right'] },
        { key: 'highlightColor', label: 'Animated text colour', type: 'color' },
      ]},
    ],
  },
  hotspot: {
    sections: [
      { title: 'Content', fields: [
        { key: 'title', label: 'Title', type: 'text' },
        { key: 'image', label: 'Site plan / floor plan image', type: 'image' },
        { key: 'imageAlt', label: 'Image alt text', type: 'text' },
        { key: 'items', label: 'Markers (position in % from left / top)', type: 'array-items' },
      ]},
      { title: 'Settings', fields: [
        { key: 'trigger', label: 'Show tooltip on', type: 'select', options: ['hover', 'click'] },
        { key: 'showLegend', label: 'Show legend under the image', type: 'toggle' },
        { key: 'markerSize', label: 'Marker size (px)', type: 'number' },
        { key: 'markerColor', label: 'Marker colour', type: 'color' },
      ]},
    ],
  },
  counter: {
    sections: [
      { title: 'Content', fields: [
        { key: 'start', label: 'Starting number', type: 'number' },
        { key: 'end', label: 'Ending number', type: 'text' },
        { key: 'prefix', label: 'Prefix', type: 'text' },
        { key: 'suffix', label: 'Suffix', type: 'text' },
        { key: 'title', label: 'Title', type: 'text' },
      ]},
      { title: 'Settings', fields: [
        { key: 'duration', label: 'Animation duration (ms)', type: 'number' },
        { key: 'separator', label: 'Thousands separator', type: 'toggle' },
        { key: 'align', label: 'Alignment', type: 'select', options: ['center', 'left', 'right'] },
        { key: 'numberColor', label: 'Number colour', type: 'color' },
      ]},
    ],
  },
  'star-rating': {
    sections: [
      { title: 'Content', fields: [
        { key: 'rating', label: 'Rating', type: 'number' },
        { key: 'scale', label: 'Scale', type: 'select', options: ['5', '10'] },
        { key: 'label', label: 'Label', type: 'text' },
        { key: 'showValue', label: 'Show value (e.g. 4.5/5)', type: 'toggle' },
      ]},
      { title: 'Style', fields: [
        { key: 'size', label: 'Star size (px)', type: 'number' },
        { key: 'starColor', label: 'Star colour', type: 'color' },
        { key: 'align', label: 'Alignment', type: 'select', options: ['center', 'left', 'right'] },
      ]},
    ],
  },
  'progress-bar': {
    sections: [
      { title: 'Content', fields: [
        { key: 'title', label: 'Title', type: 'text' },
        { key: 'items', label: 'Bars', type: 'array-items' },
        { key: 'showPercent', label: 'Show percentage', type: 'toggle' },
      ]},
      { title: 'Style', fields: [
        { key: 'height', label: 'Bar height (px)', type: 'number' },
        { key: 'barColor', label: 'Bar colour', type: 'color' },
        { key: 'trackColor', label: 'Track colour', type: 'color' },
      ]},
    ],
  },
  'price-list': {
    sections: [
      { title: 'Template', fields: [
        { key: 'template', label: 'Template (list = classic rows, cards = price cards)', type: 'select', options: ['list', 'cards'] },
      ]},
      { title: 'Content', fields: [
        { key: 'eyebrow', label: 'Small label above title (cards template)', type: 'text' },
        { key: 'title', label: 'Title', type: 'text' },
        { key: 'items', label: 'Items', type: 'array-items' },
      ]},
      { title: 'Style', fields: [
        { key: 'separator', label: 'Separator (list template)', type: 'select', options: ['dotted', 'dashed', 'solid', 'none'] },
        { key: 'priceColor', label: 'Price colour', type: 'color' },
      ]},
      { title: 'Cards layout (cards template)', fields: [
        { key: 'cardsPerRow', label: 'Cards in one line', type: 'select', options: ['1', '2', '3', '4', '5', '6'] },
        { key: 'cardsMaxWidth', label: 'Cards area max width (px, 0 = default)', type: 'number' },
        { key: 'cardGap', label: 'Space between cards (px)', type: 'number' },
        { key: 'cardMinWidth', label: 'Smallest card width before wrapping (px)', type: 'number' },
        { key: 'accentColor', label: 'Accent colour (button, lines, shadow)', type: 'color' },
        { key: 'cardBg', label: 'Card background', type: 'color' },
        { key: 'cardTextColor', label: 'Card text colour', type: 'color' },
      ]},
    ],
  },
  'flip-box': {
    sections: [
      { title: 'Front', fields: [
        { key: 'frontTitle', label: 'Title', type: 'text' },
        { key: 'frontDescription', label: 'Description', type: 'textarea' },
        { key: 'frontIcon', label: 'Icon (optional)', type: 'icon' },
        { key: 'frontImage', label: 'Background image (optional)', type: 'image' },
        { key: 'frontBg', label: 'Background colour', type: 'color' },
      ]},
      { title: 'Back', fields: [
        { key: 'backTitle', label: 'Title', type: 'text' },
        { key: 'backDescription', label: 'Description', type: 'textarea' },
        { key: 'buttonText', label: 'Button text (empty hides it)', type: 'text' },
        { key: 'buttonUrl', label: 'Button link', type: 'text' },
        { key: 'backBg', label: 'Background colour', type: 'color' },
        { key: 'backTextColor', label: 'Text colour', type: 'color' },
      ]},
      { title: 'Settings', fields: [
        { key: 'direction', label: 'Flip direction', type: 'select', options: ['right', 'left', 'up', 'down'] },
        { key: 'height', label: 'Height (px)', type: 'number' },
      ]},
    ],
  },
  'hamburger-menu': {
    sections: [
      { title: 'Menu', fields: [
        { key: 'items', label: 'Menu links', type: 'array-items' },
        { key: 'panelTitle', label: 'Panel title', type: 'text' },
      ]},
      { title: 'Layout', fields: [
        { key: 'display', label: 'Show links', type: 'select', options: ['always', 'inline-desktop'] },
        { key: 'align', label: 'Button alignment', type: 'select', options: ['right', 'left', 'center'] },
        { key: 'position', label: 'Panel slides in from', type: 'select', options: ['right', 'left'] },
        { key: 'width', label: 'Panel width (px)', type: 'number' },
        { key: 'iconSize', label: 'Icon size (px)', type: 'number' },
      ]},
      { title: 'Colours', fields: [
        { key: 'linkColor', label: 'Menu link colour', type: 'color' },
        { key: 'activeLinkColor', label: 'Active link colour', type: 'color' },
        { key: 'hoverLinkColor', label: 'Hover link colour (empty = active colour)', type: 'color' },
        { key: 'iconColor', label: 'Hamburger icon colour', type: 'color' },
        { key: 'closeIconColor', label: 'Close (✕) icon colour (empty = hamburger icon colour)', type: 'color' },
        { key: 'panelTitleColor', label: 'Panel title colour', type: 'color' },
        { key: 'panelBg', label: 'Panel background', type: 'color' },
      ]},
    ],
  },
  'off-canvas': {
    sections: [
      { title: 'Button', fields: [
        { key: 'buttonText', label: 'Button text', type: 'text' },
        { key: 'align', label: 'Alignment', type: 'select', options: ['center', 'left', 'right'] },
        { key: 'buttonColor', label: 'Button colour', type: 'color' },
        { key: 'buttonTextColor', label: 'Button text colour', type: 'color' },
      ]},
      { title: 'Panel', fields: [
        { key: 'panelTitle', label: 'Panel title', type: 'text' },
        { key: 'body', label: 'Text', type: 'textarea' },
        { key: 'showForm', label: 'Show a form', type: 'toggle' },
        { key: 'formId', label: 'Form', type: 'form-select' },
        { key: 'position', label: 'Slides in from', type: 'select', options: ['right', 'left'] },
        { key: 'width', label: 'Panel width (px)', type: 'number' },
        { key: 'panelBg', label: 'Panel background', type: 'color' },
      ]},
    ],
  },
  'visual-journey': {
    sections: [
      { title: 'Content', fields: [
        { key: 'title', label: 'Heading', type: 'text' },
        { key: 'description', label: 'Paragraph below heading (optional)', type: 'textarea' },
        { key: 'showDivider', label: 'Show line under heading', type: 'toggle' },
        { key: 'images', label: 'Images', type: 'array-items' },
        { key: 'anchor', label: 'Section ID (menu scroll)', type: 'text' },
      ]},
      { title: 'Slider', fields: [
        { key: 'imageHeight', label: 'Image height (px)', type: 'number' },
        { key: 'imageRadius', label: 'Image corner radius (px)', type: 'number' },
        { key: 'accentColor', label: 'Accent colour (heading, line, dot)', type: 'color' },
        { key: 'arrowColor', label: 'Arrow colour', type: 'color' },
        { key: 'autoplay', label: 'Autoplay', type: 'toggle' },
        { key: 'interval', label: 'Autoplay interval (ms)', type: 'number' },
      ]},
      { title: 'Button (optional)', fields: ctaFields('button', 'Button', { textKey: 'buttonText', url: true }) },
    ],
  },
  'ipixxel-hero': {
    sections: [
      { title: 'Layout', fields: [
        { key: 'variant', label: 'Template', type: 'select', options: ['grand-band', 'skyline', 'offer-slider', 'emerald-slider', 'modern-form'] },
        { key: 'accentColor', label: 'Accent colour (band / gold lines / buttons)', type: 'color' },
      ]},
      { title: 'Content', fields: [
        { key: 'image', label: 'Background image (first slide)', type: 'image' },
        { key: 'logo', label: 'Logo image', type: 'image' },
        { key: 'logoText', label: 'Logo text (when no logo image)', type: 'text' },
        { key: 'location', label: 'Location', type: 'text' },
        { key: 'phone', label: 'Phone number', type: 'text' },
        { key: 'disclaimer', label: 'Disclaimer', type: 'text' },
        { key: 'anchor', label: 'Section ID (menu scroll)', type: 'text' },
      ]},
      { title: 'Sticky header', fields: [
        { key: 'stickyHeader', label: 'Sticky header (logo & menu stay on top while scrolling)', type: 'toggle' },
        { key: 'stickyHeaderBg', label: 'Sticky header background (once scrolled; empty = template default)', type: 'color' },
      ]},
      { title: 'Grand band (template 1)', fields: [
        { key: 'brandName', label: 'Brand name', type: 'text' },
        { key: 'brandColor', label: 'Brand name colour', type: 'color' },
        { key: 'brandNumber', label: 'Big number', type: 'text' },
        { key: 'brandTitle', label: 'Project title', type: 'text' },
        { key: 'brandSubtitle', label: 'Project subtitle', type: 'text' },
        { key: 'headline', label: 'Tagline', type: 'text' },
        { key: 'legalText', label: 'RERA / legal text (top right)', type: 'textarea' },
        { key: 'qrImage', label: 'QR code image', type: 'image' },
        { key: 'bandText', label: 'Price band text', type: 'text' },
        { key: 'bandColor', label: 'Price band background (empty = none)', type: 'color' },
        { key: 'offerLabel', label: 'Offer card label', type: 'textarea' },
        { key: 'offerValue', label: 'Offer card value', type: 'text' },
      ]},
      { title: 'Skyline (template 2)', fields: [
        { key: 'logo2', label: 'Second logo image', type: 'image' },
        { key: 'skylineTitle', label: 'Title', type: 'text' },
        { key: 'stat1Label', label: 'Left stat label', type: 'text' },
        { key: 'stat1Value', label: 'Left stat value', type: 'text' },
        { key: 'stat2Label', label: 'Right stat label', type: 'text' },
        { key: 'stat2Value', label: 'Right stat value', type: 'text' },
        { key: 'tourText', label: 'Virtual tour text', type: 'text' },
        { key: 'tourUrl', label: 'Virtual tour URL', type: 'text' },
        { key: 'callText', label: 'Call text', type: 'text' },
        { key: 'skylineMenu', label: 'Menu items (open from the ☰ icon)', type: 'nav-lines' },
        { key: 'menuAnchor', label: 'Menu icon scrolls to (section ID) — only when no menu items', type: 'text' },
        { key: 'galleryText', label: 'Gallery button text', type: 'text' },
        { key: 'galleryUrl', label: 'Gallery button URL (empty = #gallery)', type: 'text' },
      ]},
      { title: 'Enquire tab (template 2)', fields: [
        ...ctaFields('primaryCta', 'Enquire tab', { textKey: 'primaryCta', url: true }),
        { key: 'primaryAnchor', label: 'Scrolls to section ID (when no URL)', type: 'text' },
      ]},
      { title: 'Offer slider (template 3)', fields: [
        { key: 'logoTagline', label: 'Logo tagline', type: 'text' },
        { key: 'offerTitle', label: 'Title', type: 'text' },
        { key: 'highlightText', label: 'Highlight (black box)', type: 'text' },
        { key: 'benefitText', label: 'Benefit text', type: 'text' },
        { key: 'benefitValue', label: 'Benefit amount', type: 'text' },
        { key: 'benefitNote', label: 'Benefit note', type: 'text' },
        { key: 'configText', label: 'Configuration tab', type: 'text' },
        { key: 'priceText', label: 'Price', type: 'text' },
        { key: 'validLabel', label: 'Validity label', type: 'text' },
        { key: 'validValue', label: 'Validity date', type: 'text' },
        { key: 'offerBadgeImage', label: 'Offer badge image (replaces text badge)', type: 'image' },
        { key: 'badgeTop', label: 'Badge small text', type: 'text' },
        { key: 'badgeTitle', label: 'Badge title', type: 'text' },
        { key: 'badgeScript', label: 'Badge script text', type: 'text' },
      ]},
      { title: 'Slides & floating buttons (templates 3 & 4)', fields: [
        { key: 'slides', label: 'More slides', type: 'array-items' },
        { key: 'textOnAllSlides', label: 'Show offer text on every slide', type: 'toggle' },
        { key: 'autoplay', label: 'Autoplay', type: 'toggle' },
        { key: 'interval', label: 'Autoplay interval (ms)', type: 'number' },
        { key: 'whatsapp', label: 'WhatsApp number (empty = phone number)', type: 'text' },
        { key: 'whatsappIcon', label: 'WhatsApp icon (upload SVG / PNG; replaces the built-in icon)', type: 'image' },
        { key: 'whatsappSize', label: 'WhatsApp icon size (px, 24–120; empty = auto)', type: 'number' },
        { key: 'showFloatingButtons', label: 'Show call / WhatsApp buttons', type: 'toggle' },
        { key: 'stickyFloatingMobile', label: 'Keep floating call / WhatsApp buttons on screen while scrolling — mobile', type: 'toggle', defaultOff: true },
        { key: 'stickyFloatingDesktop', label: 'Keep floating call / WhatsApp buttons on screen while scrolling — desktop', type: 'toggle', defaultOff: true },
      ]},
      { title: 'Emerald slider (template 4)', fields: [
        { key: 'emeraldTitle', label: 'Title', type: 'text' },
        { key: 'emeraldConfig', label: 'Configuration (left)', type: 'text' },
        { key: 'emeraldPriceLabel', label: 'Price label', type: 'text' },
        { key: 'emeraldPrice', label: 'Price', type: 'text' },
        { key: 'emeraldPlan', label: 'Payment plan (right)', type: 'text' },
        { key: 'emeraldRibbon', label: 'Offer ribbon', type: 'text' },
      ]},
      { title: 'Modern form (template 5)', fields: [
        { key: 'modernNav', label: 'Menu items', type: 'nav-lines' },
        { key: 'modernEyebrow', label: 'Small label above the title', type: 'text' },
        { key: 'modernTitle', label: 'Title (new line = new line)', type: 'textarea' },
        { key: 'modernText', label: 'Paragraph', type: 'textarea' },
        { key: 'modernFormTitle', label: 'Form card title', type: 'text' },
        { key: 'formId', label: 'Form (Form Builder)', type: 'form-select' },
      ]},
      { title: 'Menu button (template 5)', fields: [
        ...ctaFields('modernNavCta', 'Menu button', { textKey: 'modernNavCta', url: true }),
        { key: 'modernNavCtaAnchor', label: 'Scrolls to section ID (when no URL)', type: 'text' },
      ]},
      { title: 'Main button (template 5)', fields: [
        ...ctaFields('modernCta', 'Main button', { textKey: 'modernCta', url: true }),
        { key: 'modernCtaAnchor', label: 'Scrolls to section ID (when no URL)', type: 'text' },
      ]},
      { title: 'Second link (template 5)', fields: [
        ...ctaFields('modernLink', 'Second link', { textKey: 'modernLink', url: true }),
        { key: 'modernLinkAnchor', label: 'Scrolls to section ID (when no URL)', type: 'text' },
      ]},
      { title: 'Header button (template 3)', fields: [
        ...ctaFields('headerCta', 'Header button', { textKey: 'headerCta', url: true }),
        { key: 'headerCtaAnchor', label: 'Scrolls to section ID (when no URL)', type: 'text' },
      ]},
    ],
  },
  'property-carousel': {
    sections: [
      { title: 'Content', fields: [
        { key: 'title', label: 'Title', type: 'text' },
        { key: 'subtitle', label: 'Subtitle', type: 'text' },
        { key: 'items', label: 'Properties', type: 'array-items' },
        { key: 'buttonText', label: 'Card link text', type: 'text' },
      ]},
      { title: 'Carousel', fields: [
        { key: 'slidesPerView', label: 'Cards per view (desktop)', type: 'select', options: ['1', '2', '3', '4'] },
        { key: 'autoplay', label: 'Autoplay', type: 'toggle' },
        { key: 'interval', label: 'Autoplay interval (ms)', type: 'number' },
        { key: 'priceColor', label: 'Price colour', type: 'color' },
      ]},
    ],
  },
  posts: {
    sections: [
      { title: 'Content', fields: [
        { key: 'title', label: 'Title', type: 'text' },
        { key: 'subtitle', label: 'Subtitle', type: 'text' },
        { key: 'items', label: 'Posts / updates', type: 'array-items' },
      ]},
      { title: 'Layout', fields: [
        { key: 'variant', label: 'Layout', type: 'select', options: ['grid', 'list'] },
        { key: 'columns', label: 'Columns (grid)', type: 'select', options: ['1', '2', '3', '4'] },
        { key: 'showExcerpt', label: 'Show summary', type: 'toggle' },
        { key: 'readMoreText', label: 'Read more text (empty hides it)', type: 'text' },
      ]},
    ],
  },
  portfolio: {
    sections: [
      { title: 'Content', fields: [
        { key: 'title', label: 'Title', type: 'text' },
        { key: 'subtitle', label: 'Subtitle', type: 'text' },
        { key: 'items', label: 'Projects', type: 'array-items' },
      ]},
      { title: 'Layout', fields: [
        { key: 'columns', label: 'Columns', type: 'select', options: ['1', '2', '3', '4'] },
        { key: 'showFilter', label: 'Show category filter', type: 'toggle' },
        { key: 'allLabel', label: '"All" filter label', type: 'text' },
      ]},
    ],
  },
  reviews: {
    sections: [
      { title: 'Content', fields: [
        { key: 'title', label: 'Title', type: 'text' },
        { key: 'subtitle', label: 'Subtitle', type: 'text' },
        { key: 'items', label: 'Reviews', type: 'array-items' },
      ]},
      { title: 'Summary', fields: [
        { key: 'showSummary', label: 'Show average rating', type: 'toggle' },
        { key: 'averageRating', label: 'Average rating (empty = from the reviews)', type: 'number' },
        { key: 'totalReviews', label: 'Total reviews (empty = number listed)', type: 'number' },
        { key: 'starColor', label: 'Star colour', type: 'color' },
      ]},
    ],
  },
  accordion: {
    sections: [
      { title: 'Content', fields: [
        { key: 'title', label: 'Title', type: 'text' },
        { key: 'subtitle', label: 'Subtitle', type: 'text' },
        { key: 'items', label: 'Accordion items', type: 'array-items' },
      ]},
      { title: 'Behaviour', fields: [
        { key: 'openFirst', label: 'Open first item', type: 'toggle' },
        { key: 'allowMultiple', label: 'Allow multiple open', type: 'toggle' },
      ]},
    ],
  },
  'video-gallery': {
    sections: [
      { title: 'Content', fields: [
        { key: 'title', label: 'Title', type: 'text' },
        { key: 'subtitle', label: 'Subtitle', type: 'text' },
        { key: 'items', label: 'Videos', type: 'array-items' },
      ]},
      { title: 'Layout', fields: [
        { key: 'columns', label: 'Columns', type: 'select', options: ['1', '2', '3', '4'] },
      ]},
    ],
  },
  'image-comparison': {
    sections: [
      { title: 'Content', fields: [
        { key: 'title', label: 'Title', type: 'text' },
        { key: 'subtitle', label: 'Subtitle', type: 'text' },
        { key: 'beforeImage', label: 'Before image', type: 'image' },
        { key: 'afterImage', label: 'After image', type: 'image' },
        { key: 'beforeLabel', label: 'Before label', type: 'text' },
        { key: 'afterLabel', label: 'After label', type: 'text' },
        { key: 'startPercent', label: 'Starting position (%)', type: 'number' },
      ]},
    ],
  },
  'social-share': {
    sections: [
      { title: 'Content', fields: [
        { key: 'label', label: 'Label', type: 'text' },
        { key: 'url', label: 'URL (empty uses this page)', type: 'text' },
        { key: 'networks', label: 'Networks (facebook, x, linkedin, whatsapp, email)', type: 'array-strings' },
      ]},
      { title: 'Style', fields: [
        { key: 'showCopy', label: 'Show copy link button', type: 'toggle' },
      ]},
    ],
  },
  'popup-trigger': {
    sections: [
      { title: 'Content', fields: [
        { key: 'label', label: 'Button text', type: 'text' },
        { key: 'mode', label: 'Action', type: 'select', options: ['popup', 'link'] },
        { key: 'url', label: 'Link URL (when Action = link)', type: 'text' },
        { key: 'popupTitle', label: 'Popup title', type: 'text' },
        { key: 'popupContent', label: 'Popup content', type: 'textarea' },
        { key: 'popupCtaLabel', label: 'Popup button text', type: 'text' },
        { key: 'popupCtaUrl', label: 'Popup button URL', type: 'text' },
      ]},
      { title: 'Style', fields: [
        { key: 'buttonColor', label: 'Button background', type: 'color' },
        { key: 'textColor', label: 'Button text colour', type: 'color' },
        { key: 'radius', label: 'Corner radius (px)', type: 'number' },
      ]},
    ],
  },
  'site-search': {
    sections: [
      { title: 'Content', fields: [
        { key: 'placeholder', label: 'Placeholder', type: 'text' },
        { key: 'buttonLabel', label: 'Button label', type: 'text' },
        { key: 'targetPath', label: 'Results page', type: 'text' },
        { key: 'queryParam', label: 'Query parameter', type: 'text' },
      ]},
    ],
  },
  'site-logo': {
    sections: [
      { title: 'Content', fields: [
        { key: 'image', label: 'Logo (empty shows the project name)', type: 'image' },
        { key: 'alt', label: 'Alt text', type: 'text' },
        { key: 'link', label: 'Link', type: 'text' },
      ]},
      { title: 'Style', fields: [
        { key: 'width', label: 'Width (px)', type: 'number' },
        { key: 'align', label: 'Alignment', type: 'select', options: ['left', 'center', 'right'] },
      ]},
    ],
  },
  'site-title': {
    sections: [
      { title: 'Content', fields: [
        { key: 'text', label: 'Title (empty uses the project name)', type: 'text' },
        { key: 'tag', label: 'HTML tag', type: 'select', options: ['p', 'div', 'span', 'h1', 'h2', 'h3'] },
        { key: 'link', label: 'Link', type: 'text' },
        { key: 'align', label: 'Alignment', type: 'select', options: ['left', 'center', 'right'] },
      ]},
    ],
  },
  'page-title': {
    sections: [
      { title: 'Content', fields: [
        { key: 'text', label: 'Title (empty uses the project name)', type: 'text' },
        { key: 'subtitle', label: 'Subtitle', type: 'text' },
        { key: 'tag', label: 'HTML tag', type: 'select', options: ['h1', 'h2', 'h3', 'div'] },
        { key: 'align', label: 'Alignment', type: 'select', options: ['center', 'left', 'right'] },
      ]},
    ],
  },
  breadcrumbs: {
    sections: [
      { title: 'Content', fields: [
        { key: 'showHome', label: 'Show home link', type: 'toggle' },
        { key: 'homeLabel', label: 'Home label', type: 'text' },
        { key: 'homeUrl', label: 'Home link', type: 'text' },
        { key: 'items', label: 'Path (last item = current page)', type: 'array-items' },
      ]},
      { title: 'Style', fields: [
        { key: 'separator', label: 'Separator', type: 'select', options: ['›', '/', '»', '•', '|', '→'] },
        { key: 'separatorColor', label: 'Separator colour', type: 'color' },
        { key: 'align', label: 'Alignment', type: 'select', options: ['left', 'center', 'right'] },
      ]},
    ],
  },
  'table-of-contents': {
    sections: [
      { title: 'Content', fields: [
        { key: 'title', label: 'Title', type: 'text' },
        { key: 'headings', label: 'Headings to include', type: 'select', options: ['h2', 'h2-h3', 'h2-h4'] },
        { key: 'numbered', label: 'Numbered list', type: 'toggle' },
        { key: 'collapsible', label: 'Can be collapsed', type: 'toggle' },
        { key: 'startCollapsed', label: 'Start collapsed', type: 'toggle' },
      ]},
    ],
  },
}

const TYPE_ALIASES: Record<string, BlockType> = {
  're-hero': 'project-banner',
  'hero-re': 'project-banner',
  're-project-banner': 'project-banner',
  're-overview': 'project-overview',
  're-project-overview': 'project-overview',
  're-highlights': 'project-highlights',
  're-project-highlights': 'project-highlights',
  're-amenities': 'amenities',
  're-floor-plans': 'floor-plans',
  're-pricing': 're-pricing',
  'pricing-re': 're-pricing',
  're-location': 'location',
  're-developer': 'developer',
  're-site-visit': 'site-visit',
  're-lead-form': 'lead-form',
  're-specifications': 'property-details',
  'specifications': 'property-details',
  're-construction-status': 'construction-status',
  're-offers': 'offers',
  're-banner': 'project-banner',
  're-unit-config': 'unit-config',
  're-gallery': 'gallery',
  'gallery-re': 'gallery',
  're-faq': 'faq',
  're-testimonials': 'testimonials',
  're-contact': 'contact',
};

// iPixxel Realty section widgets keep their inspector fields in one place.
Object.assign(blockFields, IPX_INSPECTOR_FIELDS as typeof blockFields);

const KNOWN_VARIANTS: Record<string, string[]> = {
  'project-banner': ['split-form', 'overlay', 'centered', 'editorial', 'framed', 'asymmetric', 'info-bar', 'framed-center', 'split-curve', 'stats'],
  'ipixxel-hero': ['grand-band', 'skyline', 'offer-slider', 'emerald-slider', 'modern-form'],
  ...IPX_KNOWN_VARIANTS,
  'project-overview': ['split', 'centered', 'cards', 'timeline'],
  'property-details': ['grid', 'table', 'two-column', 'checklist'],
  'project-highlights': ['grid', 'table', 'two-column', 'checklist'],
  'amenities': ['grid', 'chips', 'icon-grid', 'featured', 'mosaic'],
  'floor-plans': ['cards', 'list', 'showcase'],
  'unit-config': ['cards', 'listings', 'table'],
  're-pricing': ['cards', 'simple', 'comparison', 'banner'],
  'location': ['split-map', 'list', 'map-only', 'cards', 'editorial', 'advantages'],
  'developer': ['default', 'split', 'stats', 'band'],
  'lead-form': ['card', 'split', 'inline', 'default'],
  'download-brochure': ['split', 'card', 'banner', 'minimal'],
  'testimonials': ['cards', 'carousel', 'spotlight', 'band'],
  'stats': ['grid', 'bar', 'counter'],
  'hero': ['centered', 'split', 'gradient', 'minimal'],
  'features': ['grid', 'list', 'alternating'],
  'cta': ['simple', 'split', 'booking', 'banner', 'strip', 'card'],
  'icon-box': ['card', 'horizontal', 'minimal', 'centered'],
  'button': ['solid', 'outline', 'pill', 'glass'],
  'footer': ['simple', 'multi-column', 'minimal', 'premium', 'contact', 'disclaimer'],
  'posts': ['grid', 'list'],
};

/** Content fields whose element id differs from `${blockType}:${fieldKey}`. */
const FIELD_ELEMENT_ALIASES: Record<string, string> = {
  headline: 'title',
  subheadline: 'subtitle',
  text: 'title',
}

/**
 * "Style" shortcut beside a text field: opens the Element tab (typography,
 * colour, hover…) for the element that shows this field. Rendered only when
 * the section actually draws the field as its own element.
 */
function StyleFieldButton({ block, fieldKey }: { block: BlockConfig; fieldKey: string }) {
  const selectElement = useEditorStore((s) => s.selectElement)
  const [elementId, setElementId] = useState<string | null>(null)

  useEffect(() => {
    if (typeof document === 'undefined') return
    const candidates = [`${block.type}:${fieldKey}`]
    const alias = FIELD_ELEMENT_ALIASES[fieldKey]
    if (alias) candidates.push(`${block.type}:${alias}`)
    // Hero-style blocks render their "description" as the subtitle.
    if (fieldKey === 'description') candidates.push(`${block.type}:subtitle`)
    const read = () => {
      const found = candidates.find((id) =>
        document.querySelector(`[data-el-id="${CSS.escape(elementKey(block.id, id))}"]`),
      ) ?? null
      setElementId((prev) => (prev === found ? prev : found))
    }
    const scope = document.querySelector(`[data-block-id="${CSS.escape(block.id)}"]`)
    const frame = requestAnimationFrame(read)
    const observer = scope ? new MutationObserver(read) : null
    observer?.observe(scope!, { childList: true, subtree: true })
    return () => {
      cancelAnimationFrame(frame)
      observer?.disconnect()
    }
  }, [block.id, block.type, fieldKey])

  if (!elementId) return null
  return (
    <button
      type="button"
      onClick={() => selectElement(block.id, elementId)}
      className="flex items-center gap-1 px-1.5 py-0.5 rounded border border-border-default text-[10px] text-text-3 hover:text-sky-500 hover:border-sky-500/50 transition-colors"
      title="Style this text: font, size, colour, hover"
    >
      <Palette size={10} /> Style
    </button>
  )
}

function NavLinesField({
  label,
  value,
  onChange,
}: {
  label: string
  value: string
  onChange: (v: string) => void
}) {
  // Local list so half-filled rows (e.g. a just-added empty item) don't vanish.
  // If the saved value changed from outside (undo, AI rewrite), it wins.
  const [draft, setItems] = useState<NavLine[]>(() => parseNavLines(value))
  const items = serializeNavLines(draft) === value ? draft : parseNavLines(value)

  function commit(next: NavLine[]) {
    setItems(next)
    const s = serializeNavLines(next)
    if (s !== value) onChange(s)
  }
  function patch(i: number, p: Partial<NavLine>) {
    commit(items.map((it, idx) => (idx === i ? { ...it, ...p } : it)))
  }

  const input = 'w-full px-1.5 py-1 rounded border border-border-subtle bg-bg-3 text-text-0 text-[11px] outline-none focus:border-green'

  return (
    <div className="mb-2.5">
      <label className="block text-[11.5px] text-text-2 mb-1 font-medium">{label}</label>
      <p className="text-[10px] text-text-3 mb-2 leading-relaxed">
        Link to a section with <code className="text-green">#section-id</code> (match the Section ID field on that
        section) or to a page with <code className="text-green">https://…</code>. Leave the URL empty to scroll to
        the section named like the label.
      </p>
      {items.map((item, i) => (
        <div key={i} className="bg-bg-2 border border-border-default rounded p-2 mb-1.5 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[10px] text-text-3 font-medium">Item {i + 1}</span>
            <button
              type="button"
              onClick={() => commit(items.filter((_, idx) => idx !== i))}
              className="text-[10px] text-text-3 hover:text-status-red transition-colors"
            >
              Remove
            </button>
          </div>
          <div>
            <label className="block text-[10px] text-text-3 mb-0.5">Label</label>
            <input
              type="text"
              value={item.label}
              placeholder="e.g. Amenities"
              onChange={(e) => patch(i, { label: e.target.value })}
              className={input}
            />
          </div>
          <div>
            <label className="block text-[10px] text-text-3 mb-0.5">URL</label>
            <input
              type="text"
              value={item.href}
              placeholder="https://… or #section-id"
              onChange={(e) => patch(i, { href: e.target.value })}
              className={input}
            />
          </div>
          <div>
            <label className="block text-[10px] text-text-3 mb-0.5">Link target</label>
            <select
              value={item.newTab ? '_blank' : '_self'}
              onChange={(e) => patch(i, { newTab: e.target.value === '_blank' })}
              className={`${input} cursor-pointer`}
            >
              <option value="_self">Same tab</option>
              <option value="_blank">New tab</option>
            </select>
          </div>
        </div>
      ))}
      <button
        type="button"
        onClick={() => commit([...items, { label: '', href: '', newTab: false }])}
        className="text-[10px] text-green hover:text-green-dim transition-colors mt-0.5"
      >
        + Add menu item
      </button>
    </div>
  )
}

function PropertyField({ field, block }: { field: FieldDef; block: BlockConfig }) {
  const updateBlockProps = useConfigStore((s) => s.updateBlockProps)
  const switchBlockVariant = useConfigStore((s) => s.switchBlockVariant)
  const patchSite = useConfigStore((s) => s.patchSite)
  const forms = useConfigStore((s) => s.config.forms) ?? []
  const pageBlocks = useConfigStore((s) => {
    const pages = s.config.pages
    if (!pages || pages.length === 0) return s.config.blocks
    const page = pages.find((p) => p.id === s.activePageId) ?? pages[0]
    return page.blocks
  })
  // Only forms that exist under Lead Forms are offered — not the page's own
  // template-seeded forms or stale localStorage entries.
  const leadForms = useBuilderLeadForms()
  const selectableForms = leadForms ?? []
  const selectedFormId = field.type === 'form-select'
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ? String((block.props as any)[field.key] || '')
    : ''
  const orphanForm = selectedFormId && leadForms && !leadForms.some((f) => f.id === selectedFormId)
    ? forms.find((f) => f.id === selectedFormId)
    : undefined

  // For variant field, it's on the block itself
  const value = field.key === 'variant'
    ? block.variant
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    : (block.props as any)[field.key]

  const onChange = (newValue: unknown) => {
    if (field.key === 'variant') {
      switchBlockVariant(block.id, newValue as string)
    } else {
      updateBlockProps(block.id, { [field.key]: newValue })
    }
  }

  function ensureFormOnPage(formId: string) {
    if (!formId) {
      onChange(formId)
      return
    }
    const already = forms.some((f) => f.id === formId)
    if (already) {
      onChange(formId)
      return
    }
    const fromLib = selectableForms.find((f) => f.id === formId)
    if (fromLib) {
      const copy: FormDefinition = JSON.parse(JSON.stringify(fromLib))
      patchSite({ forms: [...forms, copy] })
    }
    onChange(formId)
  }

  const sectionAnchors = (() => {
    const seen = new Set<string>()
    const out: Array<{ id: string; label: string }> = []
    for (const b of pageBlocks) {
      if (b.type === 'navbar') continue
      const props = b.props as Record<string, unknown>
      const anchor =
        (typeof props.anchor === 'string' && props.anchor) ||
        (typeof props.anchorId === 'string' && props.anchorId) ||
        ''
      const id = String(anchor || '').replace(/^#/, '').trim()
      if (!id || seen.has(id)) continue
      seen.add(id)
      out.push({ id, label: `${b.type} → #${id}` })
    }
    // Common defaults always available
    for (const id of ['overview', 'amenities', 'plans', 'gallery', 'pricing', 'location', 'brochure', 'enquire']) {
      if (seen.has(id)) continue
      seen.add(id)
      out.push({ id, label: `#${id}` })
    }
    return out
  })()

  switch (field.type) {
    case 'nav-lines':
      return (
        <NavLinesField
          label={field.label}
          value={typeof value === 'string' ? value : ''}
          onChange={onChange}
        />
      )

    case 'link-lines':
      return (
        <LinkLinesField
          label={field.label}
          value={typeof value === 'string' ? value : ''}
          onChange={onChange}
        />
      )

    case 'nav-menu': {
      // Prefer structured menuItems; migrate legacy string links on first edit.
      const rawItems = Array.isArray(value) ? value : []
      const legacyLinks = Array.isArray((block.props as { links?: unknown }).links)
        ? ((block.props as { links: unknown[] }).links)
        : []
      const items: Array<{ label: string; id: string }> =
        rawItems.length > 0
          ? rawItems.map((item) => {
              if (typeof item === 'string') {
                const label = item
                return { label, id: label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') }
              }
              const obj = item as { label?: string; id?: string; href?: string }
              const label = String(obj.label || '')
              const id = String(obj.id || obj.href || '').replace(/^#/, '')
              return { label, id }
            })
          : legacyLinks.map((item) => {
              const label = typeof item === 'string' ? item : String((item as { label?: string }).label || '')
              return {
                label,
                id: label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
              }
            })

      function commit(next: Array<{ label: string; id: string }>) {
        updateBlockProps(block.id, {
          menuItems: next,
          // Keep legacy string labels in sync for older templates
          links: next.map((n) => n.label),
        })
      }

      return (
        <div className="mb-2.5">
          <label className="block text-[11.5px] text-text-2 mb-1 font-medium">{field.label}</label>
          <p className="text-[10px] text-text-3 mb-2 leading-relaxed">
            Set a label and section ID. The menu scrolls to <code className="text-green">#id</code> on the page.
            Match the Section ID field on each section.
          </p>
          {items.map((item, i) => (
            <div key={i} className="bg-bg-2 border border-border-default rounded p-2 mb-1.5 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[10px] text-text-3 font-medium">Item {i + 1}</span>
                <button
                  type="button"
                  onClick={() => commit(items.filter((_, idx) => idx !== i))}
                  className="text-[10px] text-text-3 hover:text-status-red transition-colors"
                >
                  Remove
                </button>
              </div>
              <div>
                <label className="block text-[10px] text-text-3 mb-0.5">Label</label>
                <input
                  type="text"
                  value={item.label}
                  placeholder="Amenities"
                  onChange={(e) => {
                    const updated = [...items]
                    updated[i] = { ...updated[i], label: e.target.value }
                    commit(updated)
                  }}
                  className="w-full px-1.5 py-1 rounded border border-border-subtle bg-bg-3 text-text-0 text-[11px] outline-none focus:border-green"
                />
              </div>
              <div>
                <label className="block text-[10px] text-text-3 mb-0.5">Section ID</label>
                <div className="flex gap-1">
                  <span className="px-1.5 py-1 text-[11px] text-text-3 bg-bg-3 border border-border-subtle rounded">#</span>
                  <input
                    type="text"
                    value={item.id}
                    placeholder="amenities"
                    list={`nav-anchors-${block.id}`}
                    onChange={(e) => {
                      const updated = [...items]
                      updated[i] = {
                        ...updated[i],
                        id: e.target.value.replace(/^#/, '').replace(/\s+/g, '-').toLowerCase(),
                      }
                      commit(updated)
                    }}
                    className="flex-1 px-1.5 py-1 rounded border border-border-subtle bg-bg-3 text-text-0 text-[11px] outline-none focus:border-green font-mono"
                  />
                </div>
              </div>
            </div>
          ))}
          <datalist id={`nav-anchors-${block.id}`}>
            {sectionAnchors.map((a) => (
              <option key={a.id} value={a.id}>{a.label}</option>
            ))}
          </datalist>
          <button
            type="button"
            onClick={() => commit([...items, { label: '', id: '' }])}
            className="text-[10px] text-green hover:text-green-dim transition-colors mt-0.5"
          >
            + Add menu item
          </button>
        </div>
      )
    }

    case 'form-select':
      return (
        <div className="mb-2.5">
          <label className="block text-[11.5px] text-text-2 mb-1 font-medium">{field.label}</label>
          <select
            value={String(value || '')}
            onChange={(e) => ensureFormOnPage(e.target.value)}
            className="w-full px-2 py-1.5 rounded border border-border-default bg-bg-2 text-text-0 text-xs outline-none focus:border-green cursor-pointer"
          >
            <option value="">{leadForms === null ? 'Loading forms…' : 'Select a form'}</option>
            {orphanForm ? (
              <option value={orphanForm.id} disabled>
                {orphanForm.name} (not in Lead Forms)
              </option>
            ) : null}
            {selectableForms.map((f) => (
              <option key={f.id} value={f.id}>{f.name}</option>
            ))}
          </select>
          <p className="text-[10px] text-text-3 mt-1">
            {leadForms && leadForms.length === 0
              ? 'No forms yet — create one under Lead Forms.'
              : 'Forms come from Lead Forms. Selecting one copies it onto this page so leads save on publish/preview.'}
          </p>
        </div>
      )

    case 'toggle':
      return (
        <label className="mb-2.5 flex items-center justify-between gap-2 cursor-pointer">
          <span className="text-[11.5px] text-text-2 font-medium">{field.label}</span>
          <input
            type="checkbox"
            checked={field.defaultOff ? value === true : value !== false}
            onChange={(e) => onChange(e.target.checked)}
            className="accent-[var(--color-green,#10b981)]"
          />
        </label>
      )

    case 'number':
      return (
        <div className="mb-2.5">
          <label className="block text-[11.5px] text-text-2 mb-1 font-medium">{field.label}</label>
          <input
            type="number"
            value={value === undefined || value === null || value === '' ? '' : String(value)}
            placeholder="Auto"
            onChange={(e) => onChange(e.target.value === '' ? undefined : Number(e.target.value))}
            className="w-full px-2 py-1.5 rounded border border-border-default bg-bg-2 text-text-0 text-xs outline-none focus:border-green"
          />
        </div>
      )

    case 'color': {
      const colorValue = typeof value === 'string' ? value : ''
      const pickerValue = /^#[0-9a-f]{6}$/i.test(colorValue) ? colorValue : '#000000'
      return (
        <div className="mb-2.5">
          <label className="block text-[11.5px] text-text-2 mb-1 font-medium">{field.label}</label>
          <div className="flex items-center gap-2">
            <input
              type="color"
              value={pickerValue}
              onChange={(e) => onChange(e.target.value)}
              aria-label={`${field.label} picker`}
              className="h-8 w-9 rounded border border-border-default bg-bg-2 p-1 cursor-pointer"
            />
            <input
              type="text"
              value={colorValue}
              onChange={(e) => onChange(e.target.value)}
              placeholder="#ffffff"
              aria-label={`${field.label} value`}
              className="min-w-0 flex-1 px-2 py-1.5 rounded border border-border-default bg-bg-2 text-text-0 text-xs outline-none focus:border-green"
            />
            {colorValue ? (
              <button type="button" onClick={() => onChange('')} className="px-1.5 text-text-3 hover:text-status-red text-xs" aria-label={`Clear ${field.label}`}>
                Clear
              </button>
            ) : null}
          </div>
        </div>
      )
    }

    case 'text':
      return (
        <div className="mb-2.5">
          <div className="flex items-center justify-between mb-1">
            <label className="block text-[11.5px] text-text-2 font-medium">{field.label}</label>
            <div className="flex items-center gap-1">
              <StyleFieldButton block={block} fieldKey={field.key} />
              <DynamicDataPicker onSelectTag={(tag) => onChange(tag)} />
            </div>
          </div>
          <input
            type="text"
            value={String(value || '')}
            onChange={(e) => onChange(e.target.value)}
            className="w-full px-2 py-1.5 rounded border border-border-default bg-bg-2 text-text-0 text-xs outline-none focus:border-green"
          />
        </div>
      )

    case 'textarea':
      return (
        <div className="mb-2.5">
          <div className="flex items-center justify-between mb-1">
            <label className="block text-[11.5px] text-text-2 font-medium">{field.label}</label>
            <div className="flex items-center gap-1">
              <StyleFieldButton block={block} fieldKey={field.key} />
              <DynamicDataPicker onSelectTag={(tag) => onChange(tag)} />
            </div>
          </div>
          <textarea
            value={String(value || '')}
            onChange={(e) => onChange(e.target.value)}
            rows={3}
            className="w-full px-2 py-1.5 rounded border border-border-default bg-bg-2 text-text-0 text-xs outline-none focus:border-green resize-y"
          />
        </div>
      )

    case 'select': {
      const current = String(value || '')
      // An unset/unknown value must not masquerade as the first option: the
      // browser would show it selected, so choosing it would fire no change.
      const known = field.options?.includes(current) ?? false
      return (
        <div className="mb-2.5">
          <label className="block text-[11.5px] text-text-2 mb-1 font-medium">{field.label}</label>
          <select
            value={current}
            onChange={(e) => onChange(e.target.value)}
            className="w-full px-2 py-1.5 rounded border border-border-default bg-bg-2 text-text-0 text-xs outline-none focus:border-green cursor-pointer"
          >
            {!known ? <option value={current}>{current ? `${current} (current)` : 'Default'}</option> : null}
            {field.options?.map((opt) => (
              <option key={opt} value={opt}>{opt}</option>
            ))}
          </select>
        </div>
      )
    }

    case 'image':
    case 'icon':
      return (
        <div className="mb-3">
          <MediaPicker
            kind={field.type}
            label={field.label}
            value={String(value || '')}
            compact
            onChange={(v) => onChange(v)}
          />
        </div>
      )

    case 'array-strings': {
      const items = (Array.isArray(value) ? value : []) as string[]
      return (
        <div className="mb-2.5">
          <label className="block text-[11.5px] text-text-2 mb-1 font-medium">{field.label}</label>
          {items.map((item, i) => (
            <div key={i} className="flex gap-1 mb-1">
              <input
                type="text"
                value={item}
                onChange={(e) => {
                  const updated = [...items]
                  updated[i] = e.target.value
                  onChange(updated)
                }}
                className="flex-1 px-2 py-1 rounded border border-border-default bg-bg-2 text-text-0 text-xs outline-none focus:border-green"
              />
              <button
                onClick={() => onChange(items.filter((_, idx) => idx !== i))}
                className="px-1.5 text-text-3 hover:text-status-red text-xs transition-colors"
              >
                x
              </button>
            </div>
          ))}
          <button
            onClick={() => onChange([...items, ''])}
            className="text-[10px] text-green hover:text-green-dim transition-colors mt-0.5"
          >
            + Add item
          </button>
        </div>
      )
    }

    case 'array-items': {
      const items = (Array.isArray(value) ? value : []) as Array<Record<string, unknown>>

      // Infer new item shape from existing items, or use sensible defaults per field key
      function createEmptyItem(): Record<string, unknown> {
        // Templates by block type + field key
        const blockTemplates: Partial<Record<string, Record<string, Record<string, unknown>>>> = {
          testimonials: { items: { name: '', role: '', quote: '', avatar: '', rating: '' } },
          stats: { items: { value: '', label: '' } },
          developer: { stats: { value: '', label: '' } },
          'project-banner': { stats: { value: '', label: '' } },
          'project-overview': { stats: { value: '', label: '' }, highlights: { title: '', description: '', icon: '' }, slides: { image: '', caption: '' } },
          'property-details': { items: { label: '', value: '' } },
          amenities: { items: { title: '', description: '', image: '', icon: '' } },
          location: { items: { title: '', meta: '', places: [] } },
          faq: { items: { question: '', answer: '' } },
          team: { members: { name: '', role: '', avatar: '' } },
          features: { items: { icon: '', title: '', description: '' } },
          'unit-config': { items: { type: '', config: '', area: '', price: '', image: '' } },
          're-pricing': { items: { name: '', price: '', meta: '', description: '', cta: 'Enquire', url: '' } },
          pricing: { tiers: { name: '', price: '', period: '', description: '', features: [], cta: '', featured: false } },
          'icon-box': { items: {
            title: String(block.props.title ?? ''),
            description: String(block.props.description ?? ''),
            icon: String(block.props.icon ?? ''),
            iconColor: String(block.props.iconColor ?? ''),
            iconBg: String(block.props.iconBg ?? ''),
            cardBg: String(block.props.cardBg ?? ''),
            textColor: String(block.props.textColor ?? ''),
            link: '',
            target: '_self',
          } },
          image: { images: { src: '', alt: '' } },
          gallery: { images: { src: '', alt: '', caption: '', meta: '', category: '' } },
          'floor-plans': { items: { name: '', beds: '', area: '', price: '', image: '', downloadUrl: '' } },
          footer: {
            menuLinks: { label: '', url: '' },
            socialLinks: { label: '', url: '', icon: '' },
            linkColumns: { title: '', links: '' },
          },
          accordion: { items: { title: '', content: '', items: [] } },
          'video-gallery': { items: { title: '', url: '', thumbnail: '' } },
        }
        const defaults = blockTemplates[block.type]?.[field.key] ?? ELEMENT_ITEM_TEMPLATES[block.type]?.[field.key]
        if (items.length > 0) {
          // Mirror the existing items' shape, blanked, but keep per-item
          // defaults such as a price card's "Enquire" button text — a blank
          // button text means "no button".
          const inferred: Record<string, unknown> = Object.fromEntries(
            Object.entries(items[0])
              .filter(([key]) => key !== '_id' && key !== 'hidden')
              .map(([key, current]) => [key, Array.isArray(current) ? [] : typeof current === 'boolean' ? false : '']),
          )
          const kept = Object.entries(defaults ?? {}).filter(([k, v]) => ITEM_DEFAULT_KEYS.has(k) && v !== '')
          return { ...inferred, ...Object.fromEntries(kept) }
        }
        return defaults || { title: '', description: '' }
      }

      // iPixxel widgets hide item fields the chosen template never renders.
      const customItemFields = ipxItemFieldsFor(block.type, field.key, block.variant, ITEM_FIELDS[`${block.type}.${field.key}`]);

      // Delegated to the shared list editor so every dynamic list in the
      // builder gets add / duplicate / delete / hide / drag-reorder plus a
      // styling hand-off, not just append-and-remove.
      return (
        <div className="mb-2.5">
          <ElementListEditor
            block={block}
            list={{ path: [field.key] }}
            label={field.label}
            template={createEmptyItem()}
            fields={customItemFields}
            subElements={ITEM_SUB_ELEMENTS[block.type]?.[field.key]}
          />
        </div>
      )
    }

    default:
      return null
  }
}

export function PropertiesPanel({ block }: { block: BlockConfig }) {
  const [showJson, setShowJson] = useState(false)
  const [jsonText, setJsonText] = useState("")
  const [jsonError, setJsonError] = useState<string | null>(null)
  const [showAddProp, setShowAddProp] = useState(false)
  const [newPropKey, setNewPropKey] = useState("")
  const [newPropType, setNewPropType] = useState<"text" | "textarea" | "image" | "toggle">("text")

  const updateColumnWidth = useConfigStore((s) => s.updateColumnWidth)
  const updateColumnMobileWidth = useConfigStore((s) => s.updateColumnMobileWidth)
  const updateColumnLayout = useConfigStore((s) => s.updateColumnLayout)
  const updateColumnStyle = useConfigStore((s) => s.updateColumnStyle)
  const viewport = useEditorStore((s) => s.viewport)
  const addColumn = useConfigStore((s) => s.addColumn)
  const removeColumn = useConfigStore((s) => s.removeColumn)
  const updateBlockProps = useConfigStore((s) => s.updateBlockProps)
  const updateBlock = useConfigStore((s) => s.updateBlock)

  // Normalize block type via aliases
  const normalizedType = TYPE_ALIASES[block.type] || block.type
  const schema = blockFields[normalizedType as BlockType] || blockFields[block.type as BlockType]

  // Collect all keys covered in predefined schema
  const predefinedKeys = new Set<string>()
  if (schema) {
    for (const section of schema.sections) {
      for (const field of section.fields) {
        predefinedKeys.add(field.key)
      }
    }
  }

  // Check if variant switcher is already present in schema
  const variants = KNOWN_VARIANTS[normalizedType] || KNOWN_VARIANTS[block.type]
  const hasVariantInSchema = predefinedKeys.has("variant")

  // Widgets with per-template fields (iPixxel Realty) show only the fields the
  // chosen template uses; hidden keys stay in predefinedKeys so they never
  // reappear under "Additional Properties".
  const fieldVariants = IPX_FIELD_VARIANTS[normalizedType] || IPX_FIELD_VARIANTS[block.type]
  const activeVariant = variants?.length
    ? (block.variant && variants.includes(block.variant) ? block.variant : variants[0])
    : block.variant
  const filterFields = Boolean(fieldVariants && activeVariant)
  const visibleSections = (schema?.sections ?? [])
    // Sections tied to particular variants (section.variants) show only for those.
    .filter((section) => !section.variants || section.variants.includes(block.variant ?? ''))
    .map((section) => ({
      ...section,
      fields: filterFields
        ? section.fields.filter((f) => !fieldVariants![f.key] || fieldVariants![f.key].includes(activeVariant!))
        : section.fields,
    }))
    // A section left with no fields after per-template filtering is hidden.
    .filter((section) => !filterFields || section.fields.length > 0)

  // Discover all extra properties from block.props that aren't in schema
  const extraFields: FieldDef[] = []
  const propsObj = (block.props || {}) as Record<string, unknown>
  const propKeys = Object.keys(propsObj)

  for (const key of propKeys) {
    if (predefinedKeys.has(key)) continue
    if (key === CUSTOM_FIELDS_KEY) continue
    // Other templates' saved content (see variant-content.ts); not user-editable.
    if (key === VARIANT_CONTENT_KEY) continue
    // Legacy footer string lists, superseded by the Menu & Social Links editors.
    if (block.type === "footer" && (key === "links" || key === "socials" || key === "columns")) continue
    if (key === "columns" && block.type === "columns") continue
    // Edited by the container's "Items" controls below.
    if (block.type === "columns" && (FLEX_LAYOUT_KEYS as readonly string[]).includes(key)) continue
    // Internal marker for a Div (see isDivBlock); not user-editable.
    if (block.type === "columns" && key === "kind") continue

    const val = propsObj[key]
    const lowerKey = key.toLowerCase()
    const label = key
      .replace(/([A-Z])/g, " $1")
      .replace(/[_-]/g, " ")
      .replace(/^\w/, (c) => c.toUpperCase())

    if (typeof val === "boolean") {
      extraFields.push({ key, label, type: "toggle" })
    } else if (
      lowerKey.includes("image") ||
      lowerKey.includes("img") ||
      lowerKey.includes("photo") ||
      lowerKey.includes("logo") ||
      lowerKey.includes("banner") ||
      lowerKey.includes("avatar") ||
      lowerKey.includes("src") ||
      (typeof val === "string" && /\.(jpg|jpeg|png|webp|avif|svg)$/i.test(val))
    ) {
      extraFields.push({ key, label, type: "image" })
    } else if (lowerKey.includes("formid") || lowerKey === "form") {
      extraFields.push({ key, label, type: "form-select" })
    } else if (Array.isArray(val)) {
      if (val.length === 0 || typeof val[0] === "string") {
        extraFields.push({ key, label, type: "array-strings" })
      } else {
        extraFields.push({ key, label, type: "array-items" })
      }
    } else if (
      typeof val === "string" &&
      (val.length > 50 || val.includes("\n") || lowerKey.includes("body") || lowerKey.includes("desc") || lowerKey.includes("content") || lowerKey.includes("bio") || lowerKey.includes("address"))
    ) {
      extraFields.push({ key, label, type: "textarea" })
    } else {
      extraFields.push({ key, label, type: "text" })
    }
  }

  const columns = block.type === "columns"
    ? ((block.props.columns as Array<{ width: number; mobileWidth?: number; blocks: BlockConfig[] }>) ?? [])
    : []
  // A one-column Div lays out its widgets directly (like an Elementor Div).
  const divWidgets = isDivBlock(block) && columns.length === 1

  const handleAddCustomProperty = () => {
    const cleanKey = newPropKey.trim().replace(/\s+/g, "_")
    if (!cleanKey) {
      toast.error("Please enter a property key")
      return
    }
    let initialVal: unknown = ""
    if (newPropType === "toggle") initialVal = false
    // Remember which props the user created so the page renders them; other
    // unknown props are internal to the block and must stay invisible.
    const custom = customFieldKeys(block)
    updateBlockProps(block.id, {
      [cleanKey]: initialVal,
      [CUSTOM_FIELDS_KEY]: custom.includes(cleanKey) ? custom : [...custom, cleanKey],
    })
    setNewPropKey("")
    setShowAddProp(false)
    toast.success(`Property "${cleanKey}" added to block`)
  }

  const handleApplyJson = () => {
    try {
      const parsed = JSON.parse(jsonText)
      if (parsed.props) updateBlockProps(block.id, parsed.props)
      if (parsed.variant) updateBlock(block.id, { variant: parsed.variant })
      setJsonError(null)
      toast.success("Block updated from JSON")
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : "Invalid JSON"
      setJsonError(msg)
      toast.error(`JSON Error: ${msg}`)
    }
  }

  return (
    <>
      {/* Header */}
      <div className="px-3.5 py-3 border-b border-border-default flex items-center justify-between bg-white">
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-text-2">
            Content
          </span>
          <span className="text-[10px] px-2 py-0.5 rounded-full bg-green/10 text-green font-semibold">
            {block.type}
          </span>
        </div>
        <button
          onClick={() => setShowAddProp(!showAddProp)}
          className="text-[10px] flex items-center gap-1 px-2 py-1 rounded bg-slate-100 hover:bg-slate-200 text-text-1 font-medium transition-colors"
          title="Add a custom property to this block"
        >
          <Plus size={11} />
          <span>Add Field</span>
        </button>
      </div>

      {/* Add Custom Field Form Drawer */}
      {showAddProp && (
        <div className="p-3 bg-slate-50 border-b border-border-default space-y-2 animate-in fade-in duration-150">
          <div className="text-[11px] font-semibold text-text-0">Add Custom Property</div>
          <div className="grid grid-cols-[1fr_auto] gap-2">
            <input
              type="text"
              placeholder="e.g. badge, carpetArea, rera"
              value={newPropKey}
              onChange={(e) => setNewPropKey(e.target.value)}
              className="px-2.5 py-1.5 text-xs rounded border border-border-default bg-white text-text-0 focus:outline-none focus:border-green"
            />
            <select
              value={newPropType}
              onChange={(e) => setNewPropType(e.target.value as typeof newPropType)}
              className="px-2 py-1.5 text-xs rounded border border-border-default bg-white text-text-0 focus:outline-none focus:border-green"
            >
              <option value="text">Text</option>
              <option value="textarea">Long Text</option>
              <option value="image">Image</option>
              <option value="toggle">Toggle</option>
            </select>
          </div>
          <div className="flex justify-end gap-1.5 pt-1">
            <button
              onClick={() => setShowAddProp(false)}
              className="px-2.5 py-1 text-[11px] text-text-2 hover:text-text-0"
            >
              Cancel
            </button>
            <button
              onClick={handleAddCustomProperty}
              className="px-3 py-1 text-[11px] rounded bg-green text-white font-medium hover:bg-green-dim shadow-sm"
            >
              Save Field
            </button>
          </div>
        </div>
      )}

      {/* Variant Selector (if block has variants and not explicitly in schema) */}
      {!hasVariantInSchema && variants && variants.length > 0 && (
        <Section title="Layout & Variant">
          <div className="space-y-1.5">
            <label className="text-[10px] text-text-3 uppercase font-medium">Block Layout</label>
            <select
              value={block.variant || variants[0]}
              onChange={(e) => useConfigStore.getState().switchBlockVariant(block.id, e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs rounded border border-border-default bg-white text-text-0 focus:outline-none focus:border-green cursor-pointer font-medium"
            >
              {variants.map((v) => (
                <option key={v} value={v}>
                  {v.replace(/([A-Z])/g, " $1").replace(/[_-]/g, " ").replace(/^\w/, (c) => c.toUpperCase())}
                </option>
              ))}
            </select>
          </div>
        </Section>
      )}

      {/* Predefined Schema Sections (variant sections + only the fields the chosen template uses) */}
      {visibleSections.map((section) => (
        <Section key={section.title} title={section.title}>
          {section.fields.map((field) => (
            <PropertyField key={field.key} field={field} block={block} />
          ))}
        </Section>
      ))}

      {/* Extra / Dynamic Auto-Discovered Properties */}
      {extraFields.length > 0 && (
        <Section title={schema ? "Additional Properties" : "Block Properties"}>
          {extraFields.map((field) => (
            <PropertyField key={field.key} field={field} block={block} />
          ))}
        </Section>
      )}

      {/* Empty State Fallback if zero properties exist anywhere */}
      {!schema && extraFields.length === 0 && (
        <div className="p-4 text-center space-y-2">
          <p className="text-[11px] text-text-2">
            No properties currently found on this block.
          </p>
          <button
            onClick={() => setShowAddProp(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-green text-white text-xs font-semibold hover:bg-green-dim transition-colors shadow-sm"
          >
            <Plus size={13} /> Add First Property
          </button>
        </div>
      )}

      {/* Column Width Editor */}
      {block.type === "columns" && divWidgets ? (
        <Section title="Items">
          {/* A one-column Div: lay out the widgets inside it. */}
          <FlexItemsControls
            value={readFlexLayout(columns[0])}
            defaultDirection="column"
            showGap
            onChange={(patch) => updateColumnLayout(block.id, 0, patch)}
          />
          <p className="text-[10px] text-text-3 leading-snug mt-2">
            Lays out the widgets inside this Div.
          </p>
        </Section>
      ) : block.type === "columns" ? (
        <Section title="Items">
          {/* How the container lays out its columns. */}
          <FlexItemsControls
            value={readFlexLayout(block.props)}
            defaultDirection="row"
            onChange={(patch) => updateBlockProps(block.id, patch)}
          />
          <p className="text-[10px] text-text-3 leading-snug mt-2">
            Justify Content shows when the columns don&apos;t fill the full width (e.g. two 30% columns).
          </p>
        </Section>
      ) : null}

      {block.type === "columns" && (
        <Section title="Columns">
          <div className="space-y-2">
            {viewport === "mobile" ? (
              <p className="text-[10px] text-text-3 leading-snug">
                Mobile widths — these only apply on phones and never change desktop or tablet. 100% shows one column per row.
              </p>
            ) : null}
            {columns.map((col, i) => (
              <div key={i} className="bg-slate-50 border border-border-default rounded p-2">
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[10px] text-text-3 font-medium">Column {i + 1}</span>
                  <div className="flex items-center gap-1">
                    <span className="text-[10px] text-text-3 font-mono">
                      {viewport === "mobile" ? `${col.mobileWidth ?? 100}%` : `${col.width}%`}
                    </span>
                    {columns.length > 1 && (
                      <button
                        onClick={() => removeColumn(block.id, i)}
                        className="text-[10px] text-text-3 hover:text-status-red transition-colors"
                        title="Remove column"
                      >
                        x
                      </button>
                    )}
                  </div>
                </div>
                <input
                  type="range"
                  min={10}
                  max={viewport === "mobile" ? 100 : 90}
                  // Mobile edits the phone-only width; desktop/tablet edit the shared one.
                  value={viewport === "mobile" ? (col.mobileWidth ?? 100) : col.width}
                  onChange={(e) =>
                    viewport === "mobile"
                      ? updateColumnMobileWidth(block.id, i, Number(e.target.value))
                      : updateColumnWidth(block.id, i, Number(e.target.value))
                  }
                  className="w-full h-1.5 rounded-full appearance-none bg-slate-200 cursor-pointer accent-green"
                />
                <div className="text-[9px] text-text-3 mt-0.5">{col.blocks.length} widget(s) in this column</div>
                {/* This column's own background, separate from the Div's. */}
                {!divWidgets && (
                  <ColumnBackgroundControls
                    value={readColumnStyle(col)}
                    onChange={(patch) => updateColumnStyle(block.id, i, patch)}
                  />
                )}
                {/* How this column lays out its own widgets. */}
                {!divWidgets && (
                <details className="mt-1.5 group/items" open={Object.values(readFlexLayout(col)).some((v) => v !== undefined) || undefined}>
                  <summary className="text-[10px] text-text-2 cursor-pointer select-none hover:text-text-0">Items in this column</summary>
                  <div className="mt-2">
                    <FlexItemsControls
                      value={readFlexLayout(col)}
                      defaultDirection="column"
                      showGap
                      onChange={(patch) => updateColumnLayout(block.id, i, patch)}
                    />
                  </div>
                </details>
                )}
              </div>
            ))}
            {columns.length < 6 && (
              <button
                onClick={() => addColumn(block.id)}
                className="w-full py-1.5 rounded border border-dashed border-border-default text-[10px] text-text-3 hover:border-green hover:text-green transition-colors"
              >
                + Add Column
              </button>
            )}
          </div>
        </Section>
      )}

      {(block.type === "hero" || block.type === "project-banner") && (
        <Section title="Items">
          <FlexItemsControls
            value={readFlexLayout(block.props)}
            defaultDirection="column"
            showGap
            onChange={(patch) => updateBlockProps(block.id, patch)}
          />
          <p className="text-[10px] text-text-3 leading-snug mt-2">
            Controls the hero content layout without changing its existing styles.
          </p>
        </Section>
      )}

      {/* View & Edit JSON Drawer */}
      <div className="border-t border-border-subtle bg-white">
        <button
          onClick={() => {
            if (!showJson) {
              setJsonText(JSON.stringify({ id: block.id, type: block.type, variant: block.variant, props: block.props }, null, 2))
              setJsonError(null)
            }
            setShowJson(!showJson)
          }}
          className="w-full px-3.5 py-2 flex items-center justify-between text-[10px] text-text-3 hover:text-text-2 transition-colors"
        >
          <span className="flex items-center gap-1.5">
            <Code size={11} />
            {showJson ? "Hide" : "Manage Raw"} Block JSON
          </span>
          <span className="text-[9px] font-mono text-text-3">{showJson ? "▲ Close" : "▼ Edit JSON"}</span>
        </button>
        {showJson && (
          <div className="px-3 pb-3 space-y-2">
            <textarea
              value={jsonText}
              onChange={(e) => {
                setJsonText(e.target.value)
                setJsonError(null)
              }}
              rows={8}
              className="w-full p-2 text-[10px] font-mono text-text-0 bg-slate-50 border border-border-default rounded focus:outline-none focus:border-green resize-y"
            />
            {jsonError && (
              <div className="flex items-center gap-1 text-[10px] text-status-red">
                <AlertCircle size={11} />
                <span>{jsonError}</span>
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button
                onClick={() => {
                  setJsonText(JSON.stringify({ id: block.id, type: block.type, variant: block.variant, props: block.props }, null, 2))
                  setJsonError(null)
                }}
                className="px-2.5 py-1 text-[10px] rounded border border-border-default text-text-2 hover:text-text-0"
              >
                Reset
              </button>
              <button
                onClick={handleApplyJson}
                className="px-3 py-1 text-[10px] rounded bg-green text-white font-medium hover:bg-green-dim shadow-sm flex items-center gap-1"
              >
                <Check size={11} /> Apply Changes
              </button>
            </div>
          </div>
        )}
      </div>
    </>
  )
}
