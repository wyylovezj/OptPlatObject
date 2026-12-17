/**
 * 前端日历库版本：直接读取依赖包自带的 package.json
 * 不依赖构建期 define 常量（define 在 dev 下取不到值，会导致版本为空）
 */
import { version as lunarJavascriptVersion } from 'lunar-javascript/package.json'

export const LUNAR_JS_VERSION =
  typeof lunarJavascriptVersion === 'string' ? lunarJavascriptVersion : ''
