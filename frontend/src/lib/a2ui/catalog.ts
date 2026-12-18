import type { ReactCatalogComponent } from '@a2ui/react'
import { Catalog } from '@a2ui/web_core'
import { basicCatalog } from '@a2ui/web_core/catalogs/basic/v1'
import { extensions } from './extensions'

export const catalogId = 'urn:milimili:catalog:1'
const names = [
  'Row', 'Column', 'List', 'Card', 'Tabs', 'Divider',
  'Button', 'TextField', 'CheckBox', 'ChoicePicker', 'Slider', 'DateTimeInput',
]

export const catalog = new Catalog<ReactCatalogComponent>(
  catalogId, '1.0', [...names.map(name => basicCatalog.components.get(name)!), ...extensions], [],
)
