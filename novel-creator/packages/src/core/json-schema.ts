/**
 * core/json-schema —— 函数输入/输出校验器
 *
 * 只实现角色卡 functions 真正会用到的一小组 JSON Schema 关键字：
 * type / required / properties / additionalProperties / items / enum /
 * minLength / maxLength / minimum / maximum / pattern。
 * 不假装支持 $ref、oneOf、allOf 等完整规范；遇到不支持的关键字直接忽略，
 * 由函数实现自己兜底。
 */

type JsonRecord = Record<string, unknown>;

function record(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonRecord) : {};
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function typeMatches(value: unknown, type: string): boolean {
  switch (type) {
    case 'object':
      return value !== null && typeof value === 'object' && !Array.isArray(value);
    case 'array':
      return Array.isArray(value);
    case 'string':
      return typeof value === 'string';
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value);
    case 'boolean':
      return typeof value === 'boolean';
    case 'null':
      return value === null;
    default:
      return true;
  }
}

function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

/**
 * 返回问题列表；空数组表示通过。
 * `path` 只用于报错定位（`$.graveId[0]`），不改变值。
 */
export function validateJsonSchema(
  value: unknown,
  schema: Record<string, unknown> | undefined,
  path = '$',
): string[] {
  if (!schema || Object.keys(schema).length === 0) return [];
  const issues: string[] = [];

  const declared = schema['type'];
  const types = typeof declared === 'string' ? [declared] : stringArray(declared);
  if (types.length > 0 && !types.some((type) => typeMatches(value, type))) {
    issues.push(`${path} 类型应为 ${types.join(' | ')}`);
    // 类型不对时继续查 required/properties 会产出一堆噪声，直接返回
    return issues;
  }

  const enumValues = schema['enum'];
  if (Array.isArray(enumValues) && !enumValues.some((candidate) => sameValue(candidate, value))) {
    issues.push(`${path} 不在允许枚举内`);
  }

  if (typeof value === 'string') {
    const minLength = schema['minLength'];
    const maxLength = schema['maxLength'];
    if (typeof minLength === 'number' && value.length < minLength) {
      issues.push(`${path} 长度不能小于 ${minLength}`);
    }
    if (typeof maxLength === 'number' && value.length > maxLength) {
      issues.push(`${path} 长度不能大于 ${maxLength}`);
    }
    const pattern = schema['pattern'];
    if (typeof pattern === 'string') {
      try {
        if (!new RegExp(pattern).test(value)) issues.push(`${path} 不匹配模式 ${pattern}`);
      } catch {
        // 非法正则是 schema 作者的问题，不在调用时抛运行错误
      }
    }
  }

  if (typeof value === 'number') {
    const minimum = schema['minimum'];
    const maximum = schema['maximum'];
    if (typeof minimum === 'number' && value < minimum) issues.push(`${path} 不能小于 ${minimum}`);
    if (typeof maximum === 'number' && value > maximum) issues.push(`${path} 不能大于 ${maximum}`);
  }

  if (Array.isArray(value)) {
    const itemSchema = schema['items'];
    if (itemSchema && typeof itemSchema === 'object' && !Array.isArray(itemSchema)) {
      value.forEach((item, index) => {
        issues.push(...validateJsonSchema(item, itemSchema as JsonRecord, `${path}[${index}]`));
      });
    }
    return issues;
  }

  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const objectValue = value as JsonRecord;
    const required = stringArray(schema['required']);
    for (const key of required) {
      if (!Object.prototype.hasOwnProperty.call(objectValue, key)) {
        issues.push(`${path}.${key} 是必填字段`);
      }
    }

    const properties = record(schema['properties']);
    for (const [key, propertySchema] of Object.entries(properties)) {
      if (!Object.prototype.hasOwnProperty.call(objectValue, key)) continue;
      if (propertySchema && typeof propertySchema === 'object' && !Array.isArray(propertySchema)) {
        issues.push(...validateJsonSchema(objectValue[key], propertySchema as JsonRecord, `${path}.${key}`));
      }
    }

    if (schema['additionalProperties'] === false) {
      for (const key of Object.keys(objectValue)) {
        if (!Object.prototype.hasOwnProperty.call(properties, key)) {
          issues.push(`${path}.${key} 不是允许的字段`);
        }
      }
    }
  }

  return issues;
}
