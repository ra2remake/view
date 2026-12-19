import { tr, localTable } from './language.js'
// Built-in menu translations. The roster itself comes from the active
// country definitions. None of these strings are read by the simulator.
export const titles: Record<string, string> = localTable(() => ({
  'ww:expansion-maps': tr('扩展地图库'),
  'ww:community-maps': tr('社区地图库'),
  'ww:official-maps': tr('官方地图库'),
  'lab:bots': 'Bots',
  'ww:mechanics': tr('原版 · 通用规则'),
  'ww:ra2': tr('原版 · 国家与单位'),
  'ww:yr-mechanics': tr('尤里的复仇 · 规则增量'),
  'ww:yr': tr('尤里的复仇 · 国家与单位'),
  'ww:map': tr('地图标识'),
  'ww:mode': tr('本局玩法'),
  'ww:scenario': tr('地图覆盖与开局'),
  'demo:field-lab': tr('联合演习示例'),
  'ww:oil': tr('石油争夺战'),
  'demo:rich-fields': tr('富矿 · 矿价翻倍'),
  'demo:subsidy': tr('补贴 · 每份矿石加 10'),
}))
const countries: Record<string, string> = localTable(() => ({
  americans: tr('美国'),
  alliance: tr('韩国'),
  british: tr('英国'),
  french: tr('法国'),
  germans: tr('德国'),
  russians: tr('苏联'),
  confederation: tr('古巴'),
  africans: tr('利比亚'),
  arabs: tr('伊拉克'),
  yuricountry: tr('尤里'),
}))

export const sides: Record<string, string> = localTable(() => ({
  allies: tr('盟军'),
  soviet: tr('苏军'),
  yuri: tr('尤里'),
}))
export function countryName(id: string) {
  return Object.hasOwn(countries, id) ? countries[id]! : id
}
