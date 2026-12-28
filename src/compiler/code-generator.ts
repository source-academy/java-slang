import { OPCODE } from '../ClassFile/constants/instructions'
import { ExceptionHandler, AttributeInfo } from '../ClassFile/types/attributes'
import { FIELD_FLAGS } from '../ClassFile/types/fields'
import { METHOD_FLAGS } from '../ClassFile/types/methods'
import { Node } from '../ast/types/ast'
import {
  MethodInvocation,
  Literal,
  Block,
  BinaryExpression,
  LocalVariableDeclarationStatement,
  ExpressionName,
  Assignment,
  IfStatement,
  WhileStatement,
  BasicForStatement,
  PostfixExpression,
  PrefixExpression,
  ReturnStatement,
  ThrowStatement,
  Expression,
  ArrayAccess,
  BinaryOperator,
  DoStatement,
  ClassInstanceCreationExpression,
  ExpressionStatement,
  TernaryExpression,
  LeftHandSide,
  CastExpression,
  SwitchStatement,
  SwitchCase,
  CaseLabel
} from '../ast/types/blocks-and-statements'
import { MethodDeclaration, UnannType } from '../ast/types/classes'
import { unannTypeToString } from '../types/ast/utils'
import { canCompleteNormally } from './completion'
import { ConstantPoolManager } from './constant-pool-manager'
import {
  AbstractClassInstantiationError,
  AmbiguousMethodCallError,
  BadOperandTypeError,
  BadOperandTypesError,
  ConstructNotSupportedError,
  EnumInstantiationError,
  ExceptionAlreadyCaughtError,
  ExceptionNeverThrownError,
  InconvertibleTypesError,
  LossyConversionError,
  MulticatchAlternativesRelatedError,
  MulticatchParameterAssignedError,
  NoMethodMatchingSignatureError,
  NonStaticReferenceInStaticContextError,
  UnreportedExceptionError
} from './error'
import { FieldInfo, MethodInfos, SymbolInfo, SymbolTable, VariableInfo } from './symbol-table'

type Label = {
  offset: number
  pointedBy: number[]
}

const intBinaryOp: { [type: string]: OPCODE } = {
  '+': OPCODE.IADD,
  '-': OPCODE.ISUB,
  '*': OPCODE.IMUL,
  '/': OPCODE.IDIV,
  '%': OPCODE.IREM,
  '|': OPCODE.IOR,
  '&': OPCODE.IAND,
  '^': OPCODE.IXOR,
  '<<': OPCODE.ISHL,
  '>>': OPCODE.ISHR,
  '>>>': OPCODE.IUSHR
}

const longBinaryOp: { [type: string]: OPCODE } = {
  '+': OPCODE.LADD,
  '-': OPCODE.LSUB,
  '*': OPCODE.LMUL,
  '/': OPCODE.LDIV,
  '%': OPCODE.LREM,
  '|': OPCODE.LOR,
  '&': OPCODE.LAND,
  '^': OPCODE.LXOR,
  '<<': OPCODE.LSHL,
  '>>': OPCODE.LSHR,
  '>>>': OPCODE.LUSHR
}

const floatBinaryOp: { [type: string]: OPCODE } = {
  '+': OPCODE.FADD,
  '-': OPCODE.FSUB,
  '*': OPCODE.FMUL,
  '/': OPCODE.FDIV,
  '%': OPCODE.FREM
}

const doubleBinaryOp: { [type: string]: OPCODE } = {
  '+': OPCODE.DADD,
  '-': OPCODE.DSUB,
  '*': OPCODE.DMUL,
  '/': OPCODE.DDIV,
  '%': OPCODE.DREM
}

const logicalOp: { [type: string]: OPCODE } = {
  '==': OPCODE.IF_ICMPEQ,
  '!=': OPCODE.IF_ICMPNE,
  '<': OPCODE.IF_ICMPLT,
  '<=': OPCODE.IF_ICMPLE,
  '>': OPCODE.IF_ICMPGT,
  '>=': OPCODE.IF_ICMPGE
}

const reverseLogicalOp: { [type: string]: OPCODE } = {
  '==': OPCODE.IF_ICMPNE,
  '!=': OPCODE.IF_ICMPEQ,
  '<': OPCODE.IF_ICMPGE,
  '<=': OPCODE.IF_ICMPGT,
  '>': OPCODE.IF_ICMPLE,
  '>=': OPCODE.IF_ICMPLT
}

const returnOp: { [type: string]: OPCODE } = {
  B: OPCODE.IRETURN,
  C: OPCODE.IRETURN,
  D: OPCODE.DRETURN,
  F: OPCODE.FRETURN,
  I: OPCODE.IRETURN,
  J: OPCODE.LRETURN,
  S: OPCODE.IRETURN,
  Z: OPCODE.IRETURN
}

const arrayLoadOp: { [type: string]: OPCODE } = {
  B: OPCODE.BALOAD,
  C: OPCODE.CALOAD,
  D: OPCODE.DALOAD,
  F: OPCODE.FALOAD,
  I: OPCODE.IALOAD,
  J: OPCODE.LALOAD,
  S: OPCODE.SALOAD,
  Z: OPCODE.BALOAD
}

const arrayStoreOp: { [type: string]: OPCODE } = {
  B: OPCODE.BASTORE,
  C: OPCODE.CASTORE,
  D: OPCODE.DASTORE,
  F: OPCODE.FASTORE,
  I: OPCODE.IASTORE,
  J: OPCODE.LASTORE,
  S: OPCODE.SASTORE,
  Z: OPCODE.BASTORE
}

const arrayTypeCode: { [type: string]: number } = {
  Z: 4,
  C: 5,
  F: 6,
  D: 7,
  B: 8,
  S: 9,
  I: 10,
  J: 11
}

const normalLoadOp: { [type: string]: OPCODE } = {
  B: OPCODE.ILOAD,
  C: OPCODE.ILOAD,
  D: OPCODE.DLOAD,
  F: OPCODE.FLOAD,
  I: OPCODE.ILOAD,
  J: OPCODE.LLOAD,
  S: OPCODE.ILOAD,
  Z: OPCODE.ILOAD
}

const normalStoreOp: { [type: string]: OPCODE } = {
  B: OPCODE.ISTORE,
  C: OPCODE.ISTORE,
  D: OPCODE.DSTORE,
  F: OPCODE.FSTORE,
  I: OPCODE.ISTORE,
  J: OPCODE.LSTORE,
  S: OPCODE.ISTORE,
  Z: OPCODE.ISTORE
}

// Opcodes for widening primitive conversions. byte/short/char are represented as int on the
// operand stack, so their conversions are keyed (and emitted) as int conversions.
const typeConversionsImplicit: { [key: string]: OPCODE } = {
  'I->F': OPCODE.I2F,
  'I->D': OPCODE.I2D,
  'I->J': OPCODE.I2L,
  'F->D': OPCODE.F2D,
  'J->F': OPCODE.L2F,
  'J->D': OPCODE.L2D
}

// JLS 5.1.2: legal widening primitive conversions.
const WIDENING_TARGETS: { [from: string]: string[] } = {
  B: ['S', 'I', 'J', 'F', 'D'],
  S: ['I', 'J', 'F', 'D'],
  C: ['I', 'J', 'F', 'D'],
  I: ['J', 'F', 'D'],
  J: ['F', 'D'],
  F: ['D']
}

const PRIMITIVE_NAMES: { [descriptor: string]: string } = {
  B: 'byte',
  S: 'short',
  C: 'char',
  I: 'int',
  J: 'long',
  F: 'float',
  D: 'double'
}

const INT_LIKE_TYPES = ['B', 'S', 'C', 'I']
const NUMERIC_TYPES = ['B', 'S', 'C', 'I', 'J', 'F', 'D']
const isIntLike = (t: string) => INT_LIKE_TYPES.includes(t)
const isNumeric = (t: string) => NUMERIC_TYPES.includes(t)
const isWide = (t: string) => t === 'J' || t === 'D'
const slotsOf = (t: string) => (isWide(t) ? 2 : 1)

function isWideningPrimitive(from: string, to: string): boolean {
  return WIDENING_TARGETS[from]?.includes(to) ?? false
}

function wideningOpcode(from: string, to: string): OPCODE | undefined {
  return typeConversionsImplicit[`${isIntLike(from) ? 'I' : from}->${to}`]
}

// JLS 5.6.2: binary numeric promotion.
function binaryPromotion(left: string, right: string): string {
  if (left === 'D' || right === 'D') return 'D'
  if (left === 'F' || right === 'F') return 'F'
  if (left === 'J' || right === 'J') return 'J'
  return 'I'
}

const INTEGER_LITERAL_KINDS = [
  'DecimalIntegerLiteral',
  'HexIntegerLiteral',
  'OctalIntegerLiteral',
  'BinaryIntegerLiteral'
]

/**
 * Parses the text of an integer literal (JLS 3.10.1): an optional sign, a decimal, hexadecimal
 * (`0x`), octal (leading `0`) or binary (`0b`) numeral that may contain `_` separators, and an
 * optional `L` suffix. Hexadecimal, octal and binary literals denote the two's complement bit
 * pattern of an int or long, so `0xFFFFFFFF` is -1; decimal literals must fit the signed range.
 */
function parseIntegerLiteral(text: string): { value: bigint; isLong: boolean } {
  const match = /^([+-]?)(0[xX][0-9a-fA-F_]+|0[bB][01_]+|[0-9_]+)([lL]?)$/.exec(text)
  if (!match) throw new Error(`Malformed integer literal: ${text}`)
  const [, sign, numeral, suffix] = match
  const isLong = suffix !== ''
  const digits = numeral.replace(/_/g, '')

  let magnitude: bigint
  let isDecimal = false
  if (/^0[xX]/.test(digits)) {
    magnitude = BigInt(digits)
  } else if (/^0[bB]/.test(digits)) {
    magnitude = BigInt(digits)
  } else if (/^0[0-9]/.test(digits)) {
    magnitude = BigInt('0o' + digits.slice(1)) // octal
  } else {
    magnitude = BigInt(digits)
    isDecimal = true
  }

  const bits = isLong ? 64 : 32
  const negative = sign === '-'
  if (isDecimal) {
    // a decimal literal may be one larger than the maximum, but only when it is negated
    const limit = BigInt(1) << BigInt(bits - 1)
    if (magnitude > limit || (magnitude === limit && !negative)) {
      throw new Error(`Integer number too large: ${text}`)
    }
  } else if (magnitude >> BigInt(bits)) {
    throw new Error(`Integer number too large: ${text}`)
  }
  const value = BigInt.asIntN(bits, negative ? -magnitude : magnitude)
  return { value, isLong }
}

const INT_RANGES: { [descriptor: string]: [number, number] } = {
  B: [-128, 127],
  S: [-32768, 32767],
  C: [0, 65535]
}

/**
 * Evaluates a constant expression of type byte, short, char or int (JLS 15.29), returning
 * `undefined` if the expression is not such a constant.
 */
function evaluateIntConstant(node: Node): number | undefined {
  switch (node.kind) {
    case 'Literal': {
      const { kind, value } = node.literalType
      if (kind === 'CharacterLiteral') return value.charCodeAt(0)
      if (INTEGER_LITERAL_KINDS.includes(kind)) {
        const literal = parseIntegerLiteral(value)
        return literal.isLong ? undefined : Number(literal.value)
      }
      return undefined
    }
    case 'PrefixExpression': {
      const v = evaluateIntConstant(node.expression)
      if (v === undefined) return undefined
      switch (node.operator) {
        case '+':
          return v
        case '-':
          return -v | 0
        case '~':
          return ~v
      }
      return undefined
    }
    case 'BinaryExpression': {
      const l = evaluateIntConstant(node.left)
      const r = evaluateIntConstant(node.right)
      if (l === undefined || r === undefined) return undefined
      switch (node.operator) {
        case '+':
          return (l + r) | 0
        case '-':
          return (l - r) | 0
        case '*':
          return Math.imul(l, r)
        case '/':
          return r === 0 ? undefined : Math.trunc(l / r) | 0
        case '%':
          return r === 0 ? undefined : l % r | 0
        case '&':
          return l & r
        case '|':
          return l | r
        case '^':
          return l ^ r
        case '<<':
          return l << (r & 31)
        case '>>':
          return l >> (r & 31)
        case '>>>':
          return (l >>> (r & 31)) | 0
      }
      return undefined
    }
    case 'CastExpression': {
      if (!node.isPrimitiveCast) return undefined
      const v = evaluateIntConstant(node.expression)
      if (v === undefined) return undefined
      switch (node.castType) {
        case 'int':
          return v
        case 'byte':
          return (v << 24) >> 24
        case 'short':
          return (v << 16) >> 16
        case 'char':
          return v & 0xffff
      }
      return undefined
    }
  }
  return undefined
}

/**
 * JLS 5.2: an int-typed constant expression may be assigned to a byte, short or char
 * variable if its value is representable in that type.
 */
function isNarrowableConstant(node: Node | undefined, toType: string): boolean {
  if (!node || !(toType in INT_RANGES)) return false
  const value = evaluateIntConstant(node)
  if (value === undefined) return false
  const [min, max] = INT_RANGES[toType]
  return value >= min && value <= max
}

type CompileResult = {
  stackSize: number
  resultType: string
}
const EMPTY_TYPE: string = ''

/**
 * The internal class name in a type: `LFoo;` becomes `Foo`, and a name that is not a descriptor
 * (e.g. the bare `Leaf` that `new Leaf()` has as its type) is returned unchanged. Stripping a
 * leading `L` unconditionally would turn `Leaf` into `eaf`.
 */
function classNameOf(type: string): string {
  return type.startsWith('L') && type.endsWith(';') ? type.slice(1, -1) : type
}

function areClassTypesCompatible(fromType: string, toType: string, cg: CodeGenerator): boolean {
  if (fromType.startsWith('[') || toType.startsWith('[')) {
    return isArraySubtype(fromType, toType, cg)
  }
  return classReaches(classNameOf(fromType), classNameOf(toType), cg) === true
}

// The only classes and interfaces that an array type is a subtype of (JLS 4.10.3)
const ARRAY_SUPERTYPES = ['Ljava/lang/Object;', 'Ljava/lang/Cloneable;', 'Ljava/io/Serializable;']

const isPrimitiveDescriptor = (type: string) => type.length === 1

/**
 * JLS 4.10.3: whether `from` is a subtype of `to`, when at least one of them is an array type.
 * Arrays are subtypes of Object, Cloneable and Serializable, and `S[]` is a subtype of `T[]`
 * if `S` and `T` are the same primitive type, or are reference types with `S` a subtype of `T`.
 * Multidimensional arrays are not supported, so they are only subtypes of themselves.
 */
function isArraySubtype(from: string, to: string, cg: CodeGenerator): boolean {
  if (from === to) return true
  if (from.startsWith('[[') || to.startsWith('[[')) return false
  // a class or interface is never a subtype of an array type
  if (!from.startsWith('[')) return false
  if (!to.startsWith('[')) return ARRAY_SUPERTYPES.includes(to)

  const fromComponent = from.slice(1)
  const toComponent = to.slice(1)
  if (isPrimitiveDescriptor(fromComponent) || isPrimitiveDescriptor(toComponent)) return false
  return classReaches(classNameOf(fromComponent), classNameOf(toComponent), cg) === true
}

/**
 * Whether `to` is `from`, one of its superclasses, or an interface it implements (directly or
 * through a superclass or superinterface). Returns `undefined` when `to` was not found but a
 * class on the way is unknown to the symbol table, so the answer cannot be decided.
 */
function classReaches(from: string, to: string, cg: CodeGenerator): boolean | undefined {
  return cg.symbolTable.classReaches(from, to)
}

/** `className` followed by its superclasses, nearest first (ending with java/lang/Object). */
function classChain(className: string, cg: CodeGenerator): string[] {
  const chain: string[] = []
  let name: string | undefined = className
  while (name !== undefined && !chain.includes(name)) {
    chain.push(name)
    try {
      name = cg.symbolTable.queryClass(name).parentClassName
    } catch (e) {
      break
    }
  }
  return chain
}

/**
 * The methods in `candidates` that `startClass` has, declared by itself or inherited, where a
 * method overriding another with the same signature hides it (the one declared nearest to
 * `startClass` is kept).
 */
function methodsOfClass(
  candidates: MethodInfos,
  startClass: string,
  cg: CodeGenerator
): MethodInfos {
  const chain = classChain(startClass, cg)
  const nearest = new Map<string, MethodInfos[number]>()
  for (const method of candidates) {
    const depth = chain.indexOf(method.className)
    if (depth < 0) continue
    // an override hides the method with the same parameters even if it returns a subclass
    const signature = method.typeDescriptor.slice(0, method.typeDescriptor.indexOf(')') + 1)
    const existing = nearest.get(signature)
    if (existing === undefined || depth < chain.indexOf(existing.className)) {
      nearest.set(signature, method)
    }
  }
  return [...nearest.values()]
}

/** Human-readable name of a type descriptor, for error messages. */
function describeType(descriptor: string): string {
  if (descriptor === 'Z') return 'boolean'
  if (descriptor in PRIMITIVE_NAMES) return PRIMITIVE_NAMES[descriptor]
  if (descriptor === EMPTY_TYPE) return '<unknown>'
  if (descriptor.startsWith('[')) return describeType(descriptor.slice(1)) + '[]'
  return classNameOf(descriptor).replace(/\//g, '.')
}

const ACC_INTERFACE = 0x0200
const ACC_FINAL = 0x0010
const ACC_ABSTRACT = 0x0400

/** Whether `className` is a library interface. */
function isInterfaceClass(className: string, cg: CodeGenerator): boolean {
  try {
    return (cg.symbolTable.queryClass(className).accessFlags & ACC_INTERFACE) !== 0
  } catch (e) {
    return false
  }
}

/**
 * Whether `sub` is `sup` or one of its subclasses. Returns `undefined` when this cannot be
 * determined because a class in the chain is unknown to the symbol table.
 */
function isSubclassOf(sub: string, sup: string, cg: CodeGenerator): boolean | undefined {
  if (sub === sup || sup === 'java/lang/Object') return true
  try {
    let current = cg.symbolTable.queryClass(sub)
    while (current.parentClassName) {
      if (current.parentClassName === sup) return true
      current = cg.symbolTable.queryClass(current.parentClassName)
    }
  } catch (e) {
    return undefined
  }
  return false
}

/**
 * JLS 5.5.1: a cast with an array type as the source or the target. An array can only be cast
 * to or from Object, Cloneable and Serializable (the narrowing reference conversions of
 * JLS 5.1.6 from them, and the widening ones of 5.1.5 to them), or to another array type whose
 * component type is the same primitive type, or is a reference type that the source's component
 * type can be cast to. Multidimensional arrays are not supported, so they are left to the
 * runtime check.
 */
function assertArrayCastIsLegal(fromType: string, toType: string, cg: CodeGenerator) {
  if (fromType.startsWith('[[') || toType.startsWith('[[')) return
  const inconvertible = () =>
    new InconvertibleTypesError(describeType(fromType), describeType(toType))

  if (fromType.startsWith('[') && toType.startsWith('[')) {
    const fromComponent = fromType.slice(1)
    const toComponent = toType.slice(1)
    if (fromComponent === toComponent) return
    if (isPrimitiveDescriptor(fromComponent) || isPrimitiveDescriptor(toComponent)) {
      throw inconvertible()
    }
    try {
      assertReferenceCastIsLegal(fromComponent, toComponent, cg)
    } catch (e) {
      throw e instanceof InconvertibleTypesError ? inconvertible() : e
    }
    return
  }

  // exactly one of them is an array type
  const other = fromType.startsWith('[') ? toType : fromType
  if (ARRAY_SUPERTYPES.includes(other)) return
  try {
    cg.symbolTable.queryClass(classNameOf(other))
  } catch (e) {
    return // a class the symbol table does not know is left to the runtime check
  }
  throw inconvertible()
}

/**
 * JLS 5.5.1: a cast between two classes is only legal if one is a subclass of the other, and a
 * final class can only be cast to its superclasses.
 * Anything that cannot be decided statically is left to the runtime check.
 */
function assertReferenceCastIsLegal(fromType: string, toType: string, cg: CodeGenerator) {
  if (!fromType) return
  if (fromType.startsWith('[') || toType.startsWith('[')) {
    assertArrayCastIsLegal(fromType, toType, cg)
    return
  }
  const from = classNameOf(fromType)
  const to = classNameOf(toType)
  let fromInfo, toInfo
  try {
    fromInfo = cg.symbolTable.queryClass(from)
    toInfo = cg.symbolTable.queryClass(to)
  } catch (e) {
    return
  }
  const fromIsInterface = (fromInfo.accessFlags & ACC_INTERFACE) !== 0
  const toIsInterface = (toInfo.accessFlags & ACC_INTERFACE) !== 0
  const inconvertible = () =>
    new InconvertibleTypesError(from.replace(/\//g, '.'), to.replace(/\//g, '.'))

  if (fromIsInterface || toIsInterface) {
    // JLS 5.5.1: a cast between two interfaces is always allowed, and a cast between a class
    // and an interface is allowed unless the class is final and does not implement the
    // interface (a non-final class might have a subclass that does)
    if (fromIsInterface !== toIsInterface) {
      const [classInfo, className, interfaceName] = toIsInterface
        ? [fromInfo, from, to]
        : [toInfo, to, from]
      if (
        classInfo.accessFlags & ACC_FINAL &&
        classReaches(className, interfaceName, cg) === false
      ) {
        throw inconvertible()
      }
    }
    return
  }

  // JLS 5.5.1: a final class cannot have subclasses, so it can only be cast to itself or to one
  // of its superclasses
  if (fromInfo.accessFlags & ACC_FINAL && isSubclassOf(from, to, cg) === false) {
    throw inconvertible()
  }
  if (isSubclassOf(from, to, cg) === false && isSubclassOf(to, from, cg) === false) {
    throw inconvertible()
  }
}

// Primitive descriptor -> its wrapper class' internal name.
const PRIMITIVE_WRAPPERS: { [primitive: string]: string } = {
  Z: 'java/lang/Boolean',
  B: 'java/lang/Byte',
  S: 'java/lang/Short',
  C: 'java/lang/Character',
  I: 'java/lang/Integer',
  J: 'java/lang/Long',
  F: 'java/lang/Float',
  D: 'java/lang/Double'
}

// Primitive descriptor -> the wrapper accessor that unboxes it.
const WRAPPER_UNBOX_METHODS: { [primitive: string]: string } = {
  Z: 'booleanValue',
  B: 'byteValue',
  S: 'shortValue',
  C: 'charValue',
  I: 'intValue',
  J: 'longValue',
  F: 'floatValue',
  D: 'doubleValue'
}

// Wrapper class descriptor -> the primitive it unboxes to.
const WRAPPER_DESCRIPTOR_TO_PRIMITIVE: { [descriptor: string]: string } = {
  'Ljava/lang/Boolean;': 'Z',
  'Ljava/lang/Byte;': 'B',
  'Ljava/lang/Short;': 'S',
  'Ljava/lang/Character;': 'C',
  'Ljava/lang/Integer;': 'I',
  'Ljava/lang/Long;': 'J',
  'Ljava/lang/Float;': 'F',
  'Ljava/lang/Double;': 'D'
}

/**
 * If `type` is a wrapper class descriptor, emits the unbox call (assuming the
 * wrapper reference is on top of the stack) and returns the primitive
 * descriptor. Otherwise returns `type` unchanged and emits nothing.
 */
function unboxIfWrapper(type: string, cg: CodeGenerator): string {
  const primitive = WRAPPER_DESCRIPTOR_TO_PRIMITIVE[type]
  if (!primitive) return type
  const methodRef = cg.constantPoolManager.indexMethodrefInfo(
    classNameOf(type),
    WRAPPER_UNBOX_METHODS[primitive],
    `()${primitive}`
  )
  cg.code.push(OPCODE.INVOKEVIRTUAL, 0, methodRef)
  return primitive
}

/**
 * Emits an autobox (`Wrapper.valueOf`) or unbox (`wrapper.xxxValue()`) call when
 * converting between a primitive and its exact wrapper class. Returns the net
 * operand-stack size change, or `null` if this is not a boxing conversion.
 */
function tryBoxingConversion(fromType: string, toType: string, cg: CodeGenerator): number | null {
  const isWide = (primitive: string) => primitive === 'J' || primitive === 'D'

  // primitive -> wrapper
  const boxTarget = PRIMITIVE_WRAPPERS[fromType]
  if (boxTarget && classNameOf(toType) === boxTarget) {
    const methodRef = cg.constantPoolManager.indexMethodrefInfo(
      boxTarget,
      'valueOf',
      `(${fromType})L${boxTarget};`
    )
    cg.code.push(OPCODE.INVOKESTATIC, 0, methodRef)
    return isWide(fromType) ? -1 : 0
  }

  // wrapper -> primitive
  const unboxSource = PRIMITIVE_WRAPPERS[toType]
  if (unboxSource && classNameOf(fromType) === unboxSource) {
    const methodRef = cg.constantPoolManager.indexMethodrefInfo(
      unboxSource,
      WRAPPER_UNBOX_METHODS[toType],
      `()${toType}`
    )
    cg.code.push(OPCODE.INVOKEVIRTUAL, 0, methodRef)
    return isWide(toType) ? 1 : 0
  }

  return null
}

/**
 * Emits the code converting the value on top of the operand stack from `fromType` to `toType`
 * in an assignment context (JLS 5.2) and returns the net change in operand stack slots.
 * This covers identity, widening primitive and reference conversions, boxing/unboxing
 * (optionally followed by widening) and narrowing of int constant expressions. `node` is the
 * expression that produced the value, which is needed to recognise such constants; omit it for
 * contexts where constant narrowing is not allowed (e.g. method invocation).
 */
function handleImplicitTypeConversion(
  fromType: string,
  toType: string,
  cg: CodeGenerator,
  node?: Node
): number {
  if (fromType === toType) {
    return 0
  }

  const isReferenceType = (type: string) => type.startsWith('L') || type.startsWith('[')
  if (isReferenceType(fromType) || isReferenceType(toType)) {
    if (areClassTypesCompatible(fromType, toType, cg) || fromType === '') {
      return 0
    }
    const boxingStackChange = tryBoxingConversion(fromType, toType, cg)
    if (boxingStackChange !== null) {
      return boxingStackChange
    }

    // int constant narrowed to byte/short/char, then boxed (e.g. `Byte b = 1;`)
    const wrappedPrimitive = WRAPPER_DESCRIPTOR_TO_PRIMITIVE[toType]
    if (
      wrappedPrimitive &&
      isIntLike(fromType) &&
      isNarrowableConstant(node, wrappedPrimitive) &&
      tryBoxingConversion(wrappedPrimitive, toType, cg) !== null
    ) {
      return 0
    }

    // unboxing followed by widening (e.g. `long l = integerObject;`)
    const unboxedPrimitive = WRAPPER_DESCRIPTOR_TO_PRIMITIVE[fromType]
    if (unboxedPrimitive && isWideningPrimitive(unboxedPrimitive, toType)) {
      unboxIfWrapper(fromType, cg)
      const widening = wideningOpcode(unboxedPrimitive, toType)
      if (widening !== undefined) cg.code.push(widening)
      return slotsOf(toType) - 1
    }

    // boxing followed by widening reference conversion (e.g. `Object o = 5;`, `Number n = 1;`)
    const boxClass = PRIMITIVE_WRAPPERS[fromType]
    if (boxClass) {
      const boxDescriptor = `L${boxClass};`
      const isNumberWrapper = !['Z', 'C'].includes(fromType)
      if (
        toType === 'Ljava/lang/Object;' ||
        (toType === 'Ljava/lang/Number;' && isNumberWrapper) ||
        areClassTypesCompatible(boxDescriptor, toType, cg)
      ) {
        return tryBoxingConversion(fromType, boxDescriptor, cg) as number
      }
    }
    throw new Error(`Unsupported class type conversion: ${fromType} -> ${toType}`)
  }

  if (isWideningPrimitive(fromType, toType)) {
    const opcode = wideningOpcode(fromType, toType)
    if (opcode !== undefined) cg.code.push(opcode)
    return slotsOf(toType) - slotsOf(fromType)
  }

  if (isIntLike(fromType) && isNarrowableConstant(node, toType)) {
    return 0
  }

  throw new Error(`Unsupported implicit type conversion: ${fromType}->${toType}`)
}

function generateStringConversion(valueType: string, cg: CodeGenerator): void {
  const stringClass = 'java/lang/String'

  // Map primitive types to `String.valueOf()` method descriptors
  const valueOfDescriptors: { [key: string]: string } = {
    I: '(I)Ljava/lang/String;', // int
    J: '(J)Ljava/lang/String;', // long
    F: '(F)Ljava/lang/String;', // float
    D: '(D)Ljava/lang/String;', // double
    Z: '(Z)Ljava/lang/String;', // boolean
    B: '(I)Ljava/lang/String;', // byte (promoted to int)
    S: '(I)Ljava/lang/String;', // short (promoted to int)
    C: '(C)Ljava/lang/String;' // char
  }

  const isReference = valueType.startsWith('L') || valueType.startsWith('[')
  const descriptor = isReference
    ? '(Ljava/lang/Object;)Ljava/lang/String;'
    : valueOfDescriptors[valueType]
  if (!descriptor) {
    throw new Error(`Unsupported primitive type for String conversion: ${valueType}`)
  }

  const methodIndex = cg.constantPoolManager.indexMethodrefInfo(stringClass, 'valueOf', descriptor)

  cg.code.push(OPCODE.INVOKESTATIC, 0, methodIndex)
}

function hashCode(str: string): number {
  let hash = 0
  for (let i = 0; i < str.length; i++) {
    hash = (Math.imul(hash, 31) + str.charCodeAt(i)) | 0 // Java's 32-bit overflow behavior
  }
  return hash
}

// function generateBooleanConversion(type: string, cg: CodeGenerator): number {
//   let stackChange = 0; // Tracks changes to the stack size
//
//   switch (type) {
//     case 'I': // int
//     case 'B': // byte
//     case 'S': // short
//     case 'C': // char
//       // For integer-like types, compare with zero
//       cg.code.push(OPCODE.ICONST_0); // Push 0
//       stackChange += 1; // `ICONST_0` pushes a value onto the stack
//       cg.code.push(OPCODE.IF_ICMPNE); // Compare and branch
//       stackChange -= 2; // `IF_ICMPNE` consumes two values from the stack
//       break;
//
//     case 'J': // long
//       // For long, compare with zero
//       cg.code.push(OPCODE.LCONST_0); // Push 0L
//       stackChange += 2; // `LCONST_0` pushes two values onto the stack (long takes 2 slots)
//       cg.code.push(OPCODE.LCMP); // Compare top two longs
//       stackChange -= 4; // `LCMP` consumes four values (two long operands) and pushes one result
//       cg.code.push(OPCODE.IFNE); // If not equal, branch
//       stackChange -= 1; // `IFNE` consumes one value (the comparison result)
//       break;
//
//     case 'F': // float
//       // For float, compare with zero
//       cg.code.push(OPCODE.FCONST_0); // Push 0.0f
//       stackChange += 1; // `FCONST_0` pushes a value onto the stack
//       cg.code.push(OPCODE.FCMPL); // Compare top two floats
//       stackChange -= 2; // `FCMPL` consumes two values (float operands) and pushes one result
//       cg.code.push(OPCODE.IFNE); // If not equal, branch
//       stackChange -= 1; // `IFNE` consumes one value (the comparison result)
//       break;
//
//     case 'D': // double
//       // For double, compare with zero
//       cg.code.push(OPCODE.DCONST_0); // Push 0.0d
//       stackChange += 2; // `DCONST_0` pushes two values onto the stack (double takes 2 slots)
//       cg.code.push(OPCODE.DCMPL); // Compare top two doubles
//       stackChange -= 4; // `DCMPL` consumes four values (two double operands) and pushes one result
//       cg.code.push(OPCODE.IFNE); // If not equal, branch
//       stackChange -= 1; // `IFNE` consumes one value (the comparison result)
//       break;
//
//     case 'Z': // boolean
//       // Already a boolean, no conversion needed
//       break;
//
//     default:
//       throw new Error(`Cannot convert type ${type} to boolean.`);
//   }
//
//   return stackChange; // Return the net change in stack size
// }

function getExpressionType(node: Node, cg: CodeGenerator): string {
  if (!(node.kind in codeGenerators)) {
    throw new ConstructNotSupportedError(node.kind)
  }
  const originalCode = [...cg.code] // Preserve the original code state
  const originalLabelCount = cg.labels.length
  const resultType = codeGenerators[node.kind](node, cg).resultType
  cg.code = originalCode // Restore the original code state
  cg.labels.length = originalLabelCount // Drop labels pointing into the discarded code
  return resultType
}

function isSubtype(fromType: string, toType: string, cg: CodeGenerator): boolean {
  return (
    fromType === toType ||
    isWideningPrimitive(fromType, toType) ||
    areClassTypesCompatible(fromType, toType, cg)
  )
}

/**
 * JLS 15.12.2.3 / 5.3: whether a value of `fromType` can be passed for a `toType` parameter in a
 * "loose" invocation, which additionally allows boxing and unboxing (each followed by widening).
 */
function isLooselyInvocable(fromType: string, toType: string, cg: CodeGenerator): boolean {
  if (isSubtype(fromType, toType, cg)) return true
  const boxClass = PRIMITIVE_WRAPPERS[fromType]
  if (boxClass) {
    return (
      toType === `L${boxClass};` ||
      toType === 'Ljava/lang/Object;' ||
      (toType === 'Ljava/lang/Number;' && !['Z', 'C'].includes(fromType)) ||
      areClassTypesCompatible(`L${boxClass};`, toType, cg)
    )
  }
  const unboxed = WRAPPER_DESCRIPTOR_TO_PRIMITIVE[fromType]
  return unboxed !== undefined && (unboxed === toType || isWideningPrimitive(unboxed, toType))
}

const isNullLiteral = (node: Node) => {
  return node.kind === 'Literal' && node.literalType.kind === 'NullLiteral'
}

const createIntLiteralNode = (int: number): Literal => {
  return {
    kind: 'Literal',
    literalType: { kind: 'DecimalIntegerLiteral', value: int.toString() }
  }
}

const compareJumpOp: { [op: string]: OPCODE } = {
  '==': OPCODE.IFEQ,
  '!=': OPCODE.IFNE,
  '<': OPCODE.IFLT,
  '<=': OPCODE.IFLE,
  '>': OPCODE.IFGT,
  '>=': OPCODE.IFGE
}

const negatedComparison: { [op: string]: string } = {
  '==': '!=',
  '!=': '==',
  '<': '>=',
  '<=': '>',
  '>': '<=',
  '>=': '<'
}

/**
 * Compiles the comparison `left op right` as a conditional jump to `targetLabel`, taken when the
 * comparison evaluates to `jumpIfTrue`. Operands are promoted per JLS 5.6.2 (so long, float and
 * double operands are compared with the matching *CMP instruction).
 */
function compileComparison(
  left: Node,
  right: Node,
  op: string,
  jumpIfTrue: boolean,
  targetLabel: Label,
  cg: CodeGenerator
): CompileResult {
  const boolType = cg.symbolTable.generateFieldDescriptor('boolean')
  const nullCheck = (jumpIfNull: boolean) =>
    cg.addBranchInstr(jumpIfNull ? OPCODE.IFNULL : OPCODE.IFNONNULL, targetLabel)

  if (isNullLiteral(left) && isNullLiteral(right)) {
    if (jumpIfTrue === (op === '==')) {
      cg.addBranchInstr(OPCODE.GOTO, targetLabel)
    }
    return { stackSize: 1, resultType: boolType }
  }
  if (isNullLiteral(left) || isNullLiteral(right)) {
    // the non-null operand is the one pushed onto the stack
    const l = compile(isNullLiteral(left) ? right : left, cg)
    nullCheck(jumpIfTrue === (op === '=='))
    return { stackSize: l.stackSize, resultType: boolType }
  }

  // A primitive is a single-character descriptor; everything else non-empty is a reference.
  const isReference = (t: string) => t.length > 1
  const isWrapper = (t: string) => t in WRAPPER_DESCRIPTOR_TO_PRIMITIVE
  const isEquality = op === '==' || op === '!='

  // JLS 15.21.3: `==`/`!=` between two references (wrappers included) compares the references,
  // so a wrapper is only unboxed when the other operand is not a reference.
  const l = compile(left, cg)
  const rawLeftType = l.resultType
  const unboxLeft =
    isWrapper(rawLeftType) && !(isEquality && isReference(getExpressionType(right, cg)))
  const leftType = unboxLeft ? unboxIfWrapper(rawLeftType, cg) : rawLeftType
  const insertConversionIndex = cg.code.length
  cg.code.push(OPCODE.NOP)
  const r = compile(right, cg)
  const unboxRight = isWrapper(r.resultType) && !(isEquality && isReference(rawLeftType))
  const rightType = unboxRight ? unboxIfWrapper(r.resultType, cg) : r.resultType

  // JLS 15.20.1, 15.21: relational operators need numeric operands; equality operators need two
  // numeric, two boolean or two reference operands.
  const operandsAreValid = isEquality
    ? (isNumeric(leftType) && isNumeric(rightType)) ||
      (leftType === 'Z' && rightType === 'Z') ||
      (isReference(leftType) && isReference(rightType))
    : isNumeric(leftType) && isNumeric(rightType)
  if (!operandsAreValid) {
    throw new BadOperandTypesError(op, describeType(leftType), describeType(rightType))
  }

  if (isReference(leftType) && isReference(rightType)) {
    // the operands of a reference comparison must be castable to one another
    assertReferenceCastIsLegal(leftType, rightType, cg)
  }

  const effectiveOp = jumpIfTrue ? op : negatedComparison[op]
  let stackSize: number
  if (isNumeric(leftType) && isNumeric(rightType)) {
    const promoted = binaryPromotion(leftType, rightType)
    const leftConversion = wideningOpcode(leftType, promoted)
    if (leftConversion !== undefined) cg.code[insertConversionIndex] = leftConversion
    const rightConversion = wideningOpcode(rightType, promoted)
    if (rightConversion !== undefined) cg.code.push(rightConversion)
    const slots = slotsOf(promoted)
    stackSize = Math.max(l.stackSize, slots + Math.max(r.stackSize, slots))

    if (promoted === 'I') {
      cg.addBranchInstr(jumpIfTrue ? logicalOp[op] : reverseLogicalOp[op], targetLabel)
    } else {
      // For NaN operands every comparison but != must be false: pick the *CMP variant that
      // yields a value for which the (possibly negated) jump is not taken.
      const nanResultsInGreater = op === '<' || op === '<='
      const cmp = {
        J: OPCODE.LCMP,
        F: nanResultsInGreater ? OPCODE.FCMPG : OPCODE.FCMPL,
        D: nanResultsInGreater ? OPCODE.DCMPG : OPCODE.DCMPL
      }[promoted] as OPCODE
      cg.code.push(cmp)
      cg.addBranchInstr(compareJumpOp[effectiveOp], targetLabel)
    }
  } else {
    stackSize = Math.max(l.stackSize, slotsOf(leftType) + r.stackSize)
    if (isReference(leftType)) {
      cg.addBranchInstr(effectiveOp === '==' ? OPCODE.IF_ACMPEQ : OPCODE.IF_ACMPNE, targetLabel)
    } else {
      cg.addBranchInstr(jumpIfTrue ? logicalOp[op] : reverseLogicalOp[op], targetLabel)
    }
  }
  return { stackSize, resultType: boolType }
}

/**
 * Emits code that leaves a new array on the stack for the initialiser `{a, b, ...}`
 * of an array of type `typeName` (e.g. `int[]`, `String[][]`). Nested braces
 * initialise the sub-arrays. Returns the maximum stack depth used.
 */
function compileArrayInitializer(init: any[], typeName: string, cg: CodeGenerator): number {
  if (!typeName.endsWith('[]')) {
    throw new Error(`array initializer is not allowed for the non-array type ${typeName}`)
  }
  const elemTypeName = typeName.slice(0, -2)
  const elemDescriptor = cg.symbolTable.generateFieldDescriptor(elemTypeName)
  let maxStack = compile(createIntLiteralNode(init.length), cg).stackSize
  if (elemDescriptor in arrayTypeCode) {
    cg.code.push(OPCODE.NEWARRAY, arrayTypeCode[elemDescriptor])
  } else {
    // a reference element type: a class (`Ljava/lang/String;`) or a nested array (`[I`)
    const className = elemDescriptor.startsWith('[')
      ? elemDescriptor
      : cg.symbolTable.queryClass(elemTypeName).name
    cg.code.push(OPCODE.ANEWARRAY, 0, cg.constantPoolManager.indexClassInfo(className))
  }

  init.forEach((val, i) => {
    cg.code.push(OPCODE.DUP)
    const size1 = compile(createIntLiteralNode(i), cg).stackSize
    let valueStack: number
    let conversionChange = 0
    if (Array.isArray(val)) {
      valueStack = compileArrayInitializer(val, elemTypeName, cg)
    } else {
      const { stackSize, resultType } = compile(val as Expression, cg)
      valueStack = stackSize
      conversionChange = handleImplicitTypeConversion(
        resultType,
        elemDescriptor,
        cg,
        val as Expression
      )
    }
    cg.code.push(elemDescriptor in arrayStoreOp ? arrayStoreOp[elemDescriptor] : OPCODE.AASTORE)
    maxStack = Math.max(maxStack, 2 + size1 + valueStack + conversionChange)
  })
  return maxStack
}

/**
 * Compiles one copy of a finally block (it is compiled again at each place that can leave its
 * try statement). The copy is a block of its own, so the variables it declares do not clash
 * with those of another copy, and only the finally blocks that enclose it are pending while it
 * is compiled, so a `return`, `break` or `continue` inside it does not run the block again.
 * `enclosingFinallyBlocks` is the number of finally blocks that enclose the try statement.
 * Returns the stack size that the copy needs.
 */
function compileFinallyCopy(
  finallyBlock: any,
  enclosingFinallyBlocks: number,
  cg: CodeGenerator
): number {
  const pending = cg.finallyBlockStack
  const pendingPositions = cg.finallyTryPositions
  cg.finallyBlockStack = pending.slice(0, enclosingFinallyBlocks)
  cg.finallyTryPositions = pendingPositions.slice(0, enclosingFinallyBlocks)
  cg.symbolTable.extend()
  let maxStack = 0
  try {
    for (const statement of finallyBlock.blockStatements) {
      maxStack = Math.max(maxStack, compile(statement, cg).stackSize)
    }
  } finally {
    cg.symbolTable.teardown()
    cg.finallyBlockStack = pending
    cg.finallyTryPositions = pendingPositions
  }
  return maxStack
}

/**
 * Runs the finally blocks that a jump out of the current code leaves, from the innermost to the
 * outermost one: all of the pending ones for a `return`, and only those inside the target loop
 * or switch for a `break` or `continue` (`firstLeft` is the index of the first block it leaves).
 */
function compileLeftFinallyBlocks(firstLeft: number, cg: CodeGenerator): number {
  let maxStack = 0
  for (let i = cg.finallyBlockStack.length - 1; i >= firstLeft; i--) {
    const copyStart = cg.code.length
    maxStack = Math.max(maxStack, compileFinallyCopy(cg.finallyBlockStack[i], i, cg))
    // the copy runs after leaving the try statement that the block belongs to, and every try
    // statement inside it that the jump is in, so none of their handlers cover the copy
    if (cg.code.length > copyStart) {
      for (let t = cg.finallyTryPositions[i]; t < cg.tryStack.length; t++) {
        cg.tryStack[t].gaps.push([copyStart, cg.code.length])
      }
    }
  }
  return maxStack
}

/** The parts of the range [start, end) that are not inside any of the gaps. */
function rangeWithoutGaps(
  start: number,
  end: number,
  gaps: Array<[number, number]>
): Array<[number, number]> {
  let segments: Array<[number, number]> = [[start, end]]
  for (const [gapStart, gapEnd] of gaps) {
    segments = segments.flatMap(([from, to]): Array<[number, number]> => {
      if (gapEnd <= from || gapStart >= to) return [[from, to]]
      const parts: Array<[number, number]> = []
      if (gapStart > from) parts.push([from, gapStart])
      if (gapEnd < to) parts.push([gapEnd, to])
      return parts
    })
  }
  return segments
}

/** A catch clause, with the exception classes it catches (as written, and as binary names). */
interface CatchClauseInfo {
  clause: any
  alternatives: Array<{ source: string; binary: string }>
}

/** The binary name of an exception class written in a catch clause. */
function resolveCatchClass(name: string, cg: CodeGenerator): string {
  try {
    return cg.symbolTable.queryClass(name).name
  } catch (e) {
    return name.includes('/') ? name : name.replace(/\./g, '/')
  }
}

/** The nearest class that all of the classes are subclasses of (for the type of `A | B e`). */
function commonSuperclass(classNames: string[], cg: CodeGenerator): string {
  return (
    classChain(classNames[0], cg).find(candidate =>
      classNames.every(name => cg.symbolTable.classReaches(name, candidate) === true)
    ) ?? 'java/lang/Throwable'
  )
}

/** Whether a node assigns to, increments or decrements the variable with this name. */
function assignsTo(node: any, variable: string): boolean {
  if (node === null || typeof node !== 'object') return false
  if (Array.isArray(node)) return node.some(child => assignsTo(child, variable))
  const target =
    node.kind === 'Assignment'
      ? node.left
      : (node.kind === 'PrefixExpression' || node.kind === 'PostfixExpression') &&
          (node.operator === '++' || node.operator === '--')
        ? node.expression
        : undefined
  if (target?.kind === 'ExpressionName' && target.name === variable) return true
  return Object.values(node).some(child => assignsTo(child, variable))
}

/**
 * Checks the catch clauses of a try statement whose try block can throw the given checked
 * exceptions, and notes the exceptions that no clause catches as thrown by the try statement.
 * Returns, for each clause, the checked exceptions that `throw e` of its parameter can throw.
 */
function analyseCatchClauses(
  clauses: CatchClauseInfo[],
  tryThrown: Set<string>,
  cg: CodeGenerator,
  finallyCompletes: boolean
): string[][] {
  const reaches = (from: string, to: string) => cg.symbolTable.classReaches(from, to)
  const rethrowTypes: string[][] = []
  let remaining = [...tryThrown]
  // the exception classes that the clauses before the current one catch
  const alreadyCaught: string[] = []

  for (const { alternatives } of clauses) {
    // JLS 14.20: the type of a catch parameter is a subclass of Throwable
    for (const { source, binary } of alternatives) {
      if (reaches(binary, 'java/lang/Throwable') === false) {
        throw new InconvertibleTypesError(source, 'java.lang.Throwable')
      }
    }

    // JLS 14.20: the alternatives of a multi-catch cannot be related by subclassing
    for (const [i, first] of alternatives.entries()) {
      for (const second of alternatives.slice(i + 1)) {
        if (reaches(first.binary, second.binary) === true) {
          throw new MulticatchAlternativesRelatedError(first.source, second.source)
        }
        if (reaches(second.binary, first.binary) === true) {
          throw new MulticatchAlternativesRelatedError(second.source, first.source)
        }
      }
    }

    // JLS 14.21: a catch clause is unreachable if an earlier clause of the same try statement
    // catches the same class or a superclass of it
    for (const { binary } of alternatives) {
      if (alreadyCaught.some(earlier => reaches(binary, earlier) === true)) {
        throw new ExceptionAlreadyCaughtError(exceptionDisplayName(binary))
      }
    }

    // JLS 11.2.3: a checked exception class other than Exception and Throwable can only be
    // caught if the try block can throw it, a subclass of it or a superclass of it
    for (const { binary } of alternatives) {
      if (
        cg.symbolTable.isCheckedException(binary) === true &&
        binary !== 'java/lang/Exception' &&
        binary !== 'java/lang/Throwable' &&
        ![...tryThrown].some(
          thrown => reaches(thrown, binary) !== false || reaches(binary, thrown) !== false
        )
      ) {
        throw new ExceptionNeverThrownError(exceptionDisplayName(binary))
      }
    }

    const names = alternatives.map(alternative => alternative.binary)
    alreadyCaught.push(...names)
    const isCaught = (thrown: string) => names.some(name => reaches(thrown, name) === true)
    rethrowTypes.push(remaining.filter(isCaught))
    remaining = remaining.filter(thrown => !isCaught(thrown))
  }

  // JLS 11.2.2: what no clause catches is thrown by the try statement, unless a finally block
  // that cannot complete normally replaces it
  if (finallyCompletes) cg.recordThrown(remaining)
  return rethrowTypes
}

/** Whether a value of this type can be used as a boolean: boolean, or Boolean (unboxed). */
const isBooleanType = (type: string) => type === 'Z' || type === 'Ljava/lang/Boolean;'

/** An exception class as it is named in an error message, without its package. */
const exceptionDisplayName = (className: string) =>
  (className.split('/').pop() as string).replace(/\$/g, '.')

/** A type as it is named in an error message; `null` has the empty type. */
const typeNameInMessage = (type: string) => (type === EMPTY_TYPE ? '<null>' : describeType(type))

/**
 * Compiles the condition of an `if`, a loop or a conditional expression, which must be boolean
 * or Boolean (JLS 14.9, 14.12, 14.13, 14.14, 15.25).
 */
function compileCondition(condition: Node, cg: CodeGenerator): CompileResult {
  const res = codeGenerators['LogicalExpression'](condition, cg)
  if (!isBooleanType(res.resultType)) {
    throw new InconvertibleTypesError(typeNameInMessage(res.resultType), 'boolean')
  }
  return res
}

function compile(node: Node, cg: CodeGenerator): CompileResult {
  if (!(node.kind in codeGenerators)) {
    throw new ConstructNotSupportedError(node.kind)
  }
  return codeGenerators[node.kind](node, cg)
}

const codeGenerators: { [type: string]: (node: Node, cg: CodeGenerator) => CompileResult } = {
  Block: (node: Node, cg: CodeGenerator) => {
    cg.symbolTable.extend()
    const block = node as Block
    let maxStack = 0
    let resultType = EMPTY_TYPE
    block.blockStatements.forEach(x => {
      const { stackSize: stackSize, resultType: type } = compile(x, cg)
      maxStack = Math.max(maxStack, stackSize)
      resultType = type
    })
    cg.symbolTable.teardown()

    return { stackSize: maxStack, resultType }
  },

  LocalVariableDeclarationStatement: (node: Node, cg: CodeGenerator) => {
    let maxStack = 0
    const { variableDeclaratorList: lst, localVariableType: type } =
      node as LocalVariableDeclarationStatement
    lst.forEach(v => {
      const { variableDeclaratorId: identifier, variableInitializer: vi } = v
      const curIdx = cg.maxLocals
      const variableInfo = {
        name: identifier,
        accessFlags: 0,
        index: curIdx,
        typeName: type + (v.dims ?? ''),
        typeDescriptor: cg.symbolTable.generateFieldDescriptor(type + (v.dims ?? ''))
      }
      cg.symbolTable.insertVariableInfo(variableInfo)
      if (['D', 'J'].includes(variableInfo.typeDescriptor)) {
        cg.maxLocals += 2
      } else {
        cg.maxLocals++
      }
      if (!vi) {
        return
      }
      if (Array.isArray(vi)) {
        maxStack = compileArrayInitializer(vi, variableInfo.typeName, cg)
        cg.code.push(OPCODE.ASTORE, curIdx)
      } else {
        const { stackSize: initializerStackSize, resultType: initializerType } = compile(vi, cg)
        const stackSizeChange = handleImplicitTypeConversion(
          initializerType,
          variableInfo.typeDescriptor,
          cg,
          vi
        )
        maxStack = Math.max(maxStack, initializerStackSize + stackSizeChange)
        cg.code.push(
          variableInfo.typeDescriptor in normalStoreOp
            ? normalStoreOp[variableInfo.typeDescriptor]
            : OPCODE.ASTORE,
          curIdx
        )
      }
    })
    return { stackSize: maxStack, resultType: EMPTY_TYPE }
  },

  ReturnStatement: (node: Node, cg: CodeGenerator) => {
    const { exp: expr } = node as ReturnStatement

    if (expr) {
      let { stackSize: stackSize, resultType: resultType } = compile(expr, cg)
      const declared = cg.currentMethodReturnType
      const isPrimitive = (t: string) => t.length === 1
      if (
        declared &&
        declared !== resultType &&
        (isPrimitive(declared) ||
          isPrimitive(resultType) ||
          resultType in WRAPPER_DESCRIPTOR_TO_PRIMITIVE ||
          declared in WRAPPER_DESCRIPTOR_TO_PRIMITIVE)
      ) {
        // Return statements are an assignment context: widen/box/unbox to the declared type
        const change = handleImplicitTypeConversion(resultType, declared, cg, expr)
        stackSize = Math.max(stackSize, stackSize + change, slotsOf(declared))
        resultType = declared
      }
      if (cg.finallyBlockStack.length > 0) {
        const tempIndex = cg.maxLocals
        cg.maxLocals += ['J', 'D'].includes(resultType) ? 2 : 1
        cg.code.push(
          resultType in normalStoreOp ? normalStoreOp[resultType] : OPCODE.ASTORE,
          tempIndex
        )

        stackSize = Math.max(stackSize, compileLeftFinallyBlocks(0, cg))

        cg.code.push(
          resultType in normalLoadOp ? normalLoadOp[resultType] : OPCODE.ALOAD,
          tempIndex
        )
      }
      cg.code.push(resultType in returnOp ? returnOp[resultType] : OPCODE.ARETURN)
      return { stackSize, resultType }
    }

    const finallyStack = compileLeftFinallyBlocks(0, cg)

    cg.code.push(OPCODE.RETURN)
    return { stackSize: finallyStack, resultType: cg.symbolTable.generateFieldDescriptor('void') }
  },

  BreakStatement: (node: Node, cg: CodeGenerator) => {
    // `break` leaves the innermost enclosing loop *or* switch, whichever is closer
    if (cg.breakLabels.length === 0) {
      throw new Error('Break statement not inside a loop or switch statement')
    }
    // the finally blocks of the try statements inside that loop or switch run first
    const finallyStack = compileLeftFinallyBlocks(
      cg.breakFinallyDepths[cg.breakFinallyDepths.length - 1],
      cg
    )
    cg.addBranchInstr(OPCODE.GOTO, cg.breakLabels[cg.breakLabels.length - 1])
    return { stackSize: finallyStack, resultType: EMPTY_TYPE }
  },

  ContinueStatement: (node: Node, cg: CodeGenerator) => {
    // the finally blocks of the try statements inside the loop run first
    const finallyStack = compileLeftFinallyBlocks(
      cg.loopFinallyDepths[cg.loopFinallyDepths.length - 1],
      cg
    )
    cg.addBranchInstr(OPCODE.GOTO, cg.loopLabels[cg.loopLabels.length - 1][0])
    return { stackSize: finallyStack, resultType: EMPTY_TYPE }
  },

  BasicForStatement: (node: Node, cg: CodeGenerator) => {
    cg.symbolTable.extend()
    let maxStack = 0
    const { forInit, condition, forUpdate, body: body } = node as BasicForStatement

    if (forInit instanceof Array) {
      forInit.forEach(e => (maxStack = Math.max(maxStack, compile(e, cg).stackSize)))
    } else {
      maxStack = Math.max(maxStack, compile(forInit, cg).stackSize)
    }

    const startLabel = cg.generateNewLabel()
    const continueLabel = cg.generateNewLabel()
    const endLabel = cg.generateNewLabel()
    cg.loopLabels.push([continueLabel, endLabel])
    cg.loopFinallyDepths.push(cg.finallyBlockStack.length)
    cg.breakLabels.push(endLabel)
    cg.breakFinallyDepths.push(cg.finallyBlockStack.length)

    startLabel.offset = cg.code.length

    if (condition) {
      maxStack = Math.max(maxStack, compileCondition(condition, cg).stackSize)
    }
    maxStack = Math.max(maxStack, compile(body, cg).stackSize)
    continueLabel.offset = cg.code.length
    forUpdate.forEach(e => {
      maxStack = Math.max(maxStack, compile(e, cg).stackSize)
    })

    cg.addBranchInstr(OPCODE.GOTO, startLabel)
    endLabel.offset = cg.code.length

    cg.loopLabels.pop()
    cg.loopFinallyDepths.pop()
    cg.breakLabels.pop()
    cg.breakFinallyDepths.pop()
    cg.symbolTable.teardown()
    return { stackSize: maxStack, resultType: EMPTY_TYPE }
  },

  DoStatement: (node: Node, cg: CodeGenerator) => {
    let maxStack = 0
    const { condition: condition, body: body } = node as DoStatement

    const startLabel = cg.generateNewLabel()
    const continueLabel = cg.generateNewLabel()
    const endLabel = cg.generateNewLabel()
    cg.loopLabels.push([continueLabel, endLabel])
    cg.loopFinallyDepths.push(cg.finallyBlockStack.length)
    cg.breakLabels.push(endLabel)
    cg.breakFinallyDepths.push(cg.finallyBlockStack.length)

    startLabel.offset = cg.code.length
    maxStack = Math.max(maxStack, compile(body, cg).stackSize)
    continueLabel.offset = cg.code.length
    // LogicalExpression jumps to the most recently created label when the condition is false, and
    // the body may have created labels of its own (an `if` or a `switch`), so make a fresh one
    const exitLabel = cg.generateNewLabel()
    maxStack = Math.max(maxStack, compileCondition(condition, cg).stackSize)
    cg.addBranchInstr(OPCODE.GOTO, startLabel)
    exitLabel.offset = cg.code.length
    endLabel.offset = cg.code.length

    cg.loopLabels.pop()
    cg.loopFinallyDepths.pop()
    cg.breakLabels.pop()
    cg.breakFinallyDepths.pop()
    return { stackSize: maxStack, resultType: EMPTY_TYPE }
  },

  WhileStatement: (node: Node, cg: CodeGenerator) => {
    let maxStack = 0
    const { condition, body } = node as WhileStatement

    const startLabel = cg.generateNewLabel()
    const endLabel = cg.generateNewLabel()
    cg.loopLabels.push([startLabel, endLabel])
    cg.loopFinallyDepths.push(cg.finallyBlockStack.length)
    cg.breakLabels.push(endLabel)
    cg.breakFinallyDepths.push(cg.finallyBlockStack.length)
    startLabel.offset = cg.code.length

    maxStack = Math.max(maxStack, compileCondition(condition, cg).stackSize)
    maxStack = Math.max(maxStack, compile(body, cg).stackSize)

    cg.addBranchInstr(OPCODE.GOTO, startLabel)
    cg.loopLabels.pop()
    cg.loopFinallyDepths.pop()
    cg.breakLabels.pop()
    cg.breakFinallyDepths.pop()
    endLabel.offset = cg.code.length
    return { stackSize: maxStack, resultType: EMPTY_TYPE }
  },

  IfStatement: (node: Node, cg: CodeGenerator) => {
    let maxStack = 0
    const {
      condition: condition,
      consequent: consequent,
      alternate: alternate
    } = node as IfStatement

    const elseLabel = cg.generateNewLabel()
    maxStack = Math.max(maxStack, compileCondition(condition, cg).stackSize)
    const conRes = compile(consequent, cg)
    const conSize = conRes.stackSize
    let resType = conRes.resultType
    maxStack = Math.max(maxStack, conSize)

    const endLabel = cg.generateNewLabel()
    if (alternate) {
      cg.addBranchInstr(OPCODE.GOTO, endLabel)
    }

    elseLabel.offset = cg.code.length
    if (alternate) {
      const { stackSize: altSize, resultType: altType } = compile(alternate, cg)
      maxStack = Math.max(maxStack, altSize)
      if (altType === EMPTY_TYPE) {
        resType = EMPTY_TYPE
      }
      endLabel.offset = cg.code.length
    }

    return { stackSize: maxStack, resultType: resType }
  },

  ThrowStatement: (node: Node, cg: CodeGenerator) => {
    const { expression } = node as ThrowStatement
    const res = compile(expression, cg)

    // JLS 14.18: the expression must be of a type that is assignable to Throwable (the null
    // literal, which has the empty type, is allowed and throws a NullPointerException)
    const type = res.resultType
    if (
      type !== EMPTY_TYPE &&
      (type.length === 1 ||
        type.startsWith('[') ||
        cg.symbolTable.classReaches(classNameOf(type), 'java/lang/Throwable') === false)
    ) {
      throw new InconvertibleTypesError(typeNameInMessage(type), 'java.lang.Throwable')
    }

    // JLS 11.2.2: `throw e` of a catch parameter that is not reassigned can only throw the
    // checked exceptions that the try block can throw and the catch clause catches; any other
    // throw can throw the type of its expression
    if (expression.kind === 'ExpressionName' && cg.preciseRethrows.has(expression.name)) {
      cg.recordThrown(cg.preciseRethrows.get(expression.name))
    } else if (type !== EMPTY_TYPE) {
      cg.recordThrown([classNameOf(type)])
    }

    cg.code.push(OPCODE.ATHROW)
    return { stackSize: Math.max(res.stackSize, 1), resultType: EMPTY_TYPE }
  },

  TryStatement: (node: Node, cg: CodeGenerator) => {
    let maxStack = 0
    const { block, catches } = node as any
    const finallyNode: any = (node as any).finally

    const hasCatches = catches && catches.catchClauses && catches.catchClauses.length > 0
    // JLS 11.2.2: if the finally block cannot complete normally, the exceptions of the try block
    // and of the catch blocks are discarded, and the try statement only throws those of the
    // finally block
    const finallyCompletes = !finallyNode || canCompleteNormally(finallyNode.block)

    if (!hasCatches && !finallyNode) {
      return { stackSize: compile(block, cg).stackSize, resultType: EMPTY_TYPE }
    }

    if (hasCatches || finallyNode) {
      maxStack = Math.max(maxStack, 1)
    }

    // The exception classes of each catch clause: one for `catch (A e)`, several for the
    // alternatives of a multi-catch `catch (A | B e)`
    const clauses: CatchClauseInfo[] = hasCatches
      ? catches.catchClauses.map((clause: any) => {
          const catchType = clause.catchFormalParameter.catchType
          const sources: string[] = [
            unannTypeToString(catchType.unannClassType),
            ...(catchType.classTypes ?? [])
          ]
          return {
            clause,
            alternatives: sources.map(source => ({
              source,
              binary: resolveCatchClass(source, cg)
            }))
          }
        })
      : []

    const localExceptionTable: Array<{
      startPc: number
      endPc: number
      handlerLabel: Label
      catchType: number
    }> = []

    // Push finally block onto stack so return/break/continue can access it
    const enclosingFinallyBlocks = cg.finallyBlockStack.length
    const thisTry: { gaps: Array<[number, number]> } = { gaps: [] }
    cg.tryStack.push(thisTry)
    if (finallyNode) {
      cg.finallyBlockStack.push(finallyNode.block)
      cg.finallyTryPositions.push(cg.tryStack.length - 1)
    }

    try {
      // mark start of protected region
      const tryStart = cg.generateNewLabel()
      tryStart.offset = cg.code.length

      // compile try block, noting the checked exceptions that it can throw
      cg.thrownCheckedExceptions.push(new Set())
      maxStack = Math.max(maxStack, compile(block, cg).stackSize)
      const tryThrown = cg.thrownCheckedExceptions.pop() as Set<string>
      const rethrowTypes = analyseCatchClauses(clauses, tryThrown, cg, finallyCompletes)

      // end of protected region (first instruction after try block)
      const tryEnd = cg.generateNewLabel()
      tryEnd.offset = cg.code.length

      const catchAllLabel = finallyNode ? cg.generateNewLabel() : null

      // For normal path: run finally block if it exists
      if (finallyNode) {
        maxStack = Math.max(
          maxStack,
          compileFinallyCopy(finallyNode.block, enclosingFinallyBlocks, cg)
        )
      }

      // jump over handlers when try completes normally
      const afterHandlers = cg.generateNewLabel()
      cg.addBranchInstr(OPCODE.GOTO, afterHandlers)

      // For each catch clause, emit a handler and an exception table entry
      if (hasCatches) {
        for (const [clauseIndex, { clause: catchClause, alternatives }] of clauses.entries()) {
          const handlerLabel = cg.generateNewLabel()
          handlerLabel.offset = cg.code.length

          // one exception table entry (startPc, endPc, handlerPc, catchType) for each of the
          // alternatives, all with the same handler
          const catchTypeNode = catchClause.catchFormalParameter.catchType
          for (const { binary } of alternatives) {
            localExceptionTable.push({
              startPc: tryStart.offset,
              endPc: tryEnd.offset,
              handlerLabel: handlerLabel,
              catchType: cg.constantPoolManager.indexClassInfo(binary)
            })
          }

          // create scope for catch variable
          cg.symbolTable.extend()
          // the parser gives the parameter's name as a declarator node (`e` in `catch (X e)`)
          const declaratorId = catchClause.catchFormalParameter.variableDeclaratorId
          const varName: string =
            typeof declaratorId === 'string' ? declaratorId : declaratorId.variableDeclaratorId
          // the type of a multi-catch parameter is the closest superclass of its alternatives
          const varTypeStr =
            alternatives.length === 1
              ? unannTypeToString(catchTypeNode.unannClassType)
              : commonSuperclass(
                  alternatives.map(alternative => alternative.binary),
                  cg
                )
          const varInfo = {
            name: varName,
            accessFlags: 0,
            index: cg.maxLocals,
            typeName: varTypeStr,
            typeDescriptor: cg.symbolTable.generateFieldDescriptor(varTypeStr)
          }
          cg.symbolTable.insertVariableInfo(varInfo)
          if (['J', 'D'].includes(varInfo.typeDescriptor)) {
            cg.maxLocals += 2
          } else {
            cg.maxLocals++
          }

          // at handler entry, the exception object is on the stack; store it into the local
          cg.code.push(OPCODE.ASTORE, varInfo.index)

          const catchStartOffset = cg.code.length

          // compile catch block statements; `throw e` of the parameter, if it is never assigned
          // to, only throws what the try block can throw (JLS 11.2.2)
          const catchBlock = catchClause.block
          const isPreciseRethrow = !assignsTo(catchBlock, varName)
          // JLS 14.20: a multi-catch parameter is implicitly final
          if (alternatives.length > 1 && !isPreciseRethrow) {
            throw new MulticatchParameterAssignedError(varName)
          }
          if (isPreciseRethrow) cg.preciseRethrows.set(varName, rethrowTypes[clauseIndex])
          cg.thrownCheckedExceptions.push(new Set())
          catchBlock.blockStatements.forEach((stmt: any) => {
            const { stackSize } = compile(stmt, cg)
            maxStack = Math.max(maxStack, stackSize)
          })
          const catchThrown = cg.thrownCheckedExceptions.pop() as Set<string>
          if (finallyCompletes) cg.recordThrown([...catchThrown])
          cg.preciseRethrows.delete(varName)

          const catchEndOffset = cg.code.length

          // teardown catch scope
          cg.symbolTable.teardown()

          // If finally exists, add catch-all entry for this catch block
          if (finallyNode && catchAllLabel && catchStartOffset < catchEndOffset) {
            localExceptionTable.push({
              startPc: catchStartOffset,
              endPc: catchEndOffset,
              handlerLabel: catchAllLabel,
              catchType: 0
            })
          }

          // For caught path: run finally block if it exists
          if (finallyNode) {
            maxStack = Math.max(
              maxStack,
              compileFinallyCopy(finallyNode.block, enclosingFinallyBlocks, cg)
            )
          }

          // after handler, jump to afterHandlers
          cg.addBranchInstr(OPCODE.GOTO, afterHandlers)
        }
      }

      // If finally exists, add catch-all entry for the try block after all specific catch handlers.
      // This ensures the catch clauses are matched before the generic finally rethrow path.
      if (finallyNode && catchAllLabel) {
        localExceptionTable.push({
          startPc: tryStart.offset,
          endPc: tryEnd.offset,
          handlerLabel: catchAllLabel,
          catchType: 0
        })
      }

      // If finally exists, add a catch-all handler that runs finally then rethrows
      if (finallyNode && catchAllLabel) {
        catchAllLabel.offset = cg.code.length

        // allocate temp local to store exception
        const tempIndex = cg.maxLocals
        cg.maxLocals += 1
        cg.code.push(OPCODE.ASTORE, tempIndex)

        // compile finally block inside catch-all
        maxStack = Math.max(
          maxStack,
          compileFinallyCopy(finallyNode.block, enclosingFinallyBlocks, cg)
        )

        // reload exception and rethrow
        cg.code.push(OPCODE.ALOAD, tempIndex, OPCODE.ATHROW)
      }

      // place after-handlers label
      afterHandlers.offset = cg.code.length

      // Now that all labels are resolved, push to cg.exceptionTable
      // (a handler does not cover the copies of finally blocks that jumps out of the try run)
      localExceptionTable.forEach(entry => {
        for (const [startPc, endPc] of rangeWithoutGaps(entry.startPc, entry.endPc, thisTry.gaps)) {
          cg.exceptionTable.push({
            startPc,
            endPc,
            handlerPc: entry.handlerLabel.offset,
            catchType: entry.catchType
          })
        }
      })

      return { stackSize: maxStack, resultType: EMPTY_TYPE }
    } finally {
      // Pop finally block from stack when exiting
      cg.tryStack.pop()
      if (finallyNode) {
        cg.finallyBlockStack.pop()
        cg.finallyTryPositions.pop()
      }
    }
  },

  TernaryExpression: (node: Node, cg: CodeGenerator) => {
    let maxStack = 0
    const {
      condition: condition,
      consequent: consequent,
      alternate: alternate
    } = node as TernaryExpression

    const elseLabel = cg.generateNewLabel()
    maxStack = Math.max(maxStack, compileCondition(condition, cg).stackSize)

    // JLS 15.25: numeric operands are promoted to a common type, except that an int constant
    // fitting in a byte/short/char operand keeps that narrower type.
    const conType = getExpressionType(consequent, cg)
    const altType = getExpressionType(alternate, cg)
    let resType = conType
    if (conType !== altType && isNumeric(conType) && isNumeric(altType)) {
      if ((conType === 'B' && altType === 'S') || (conType === 'S' && altType === 'B')) {
        resType = 'S'
      } else if (
        ['B', 'S', 'C'].includes(conType) &&
        altType === 'I' &&
        isNarrowableConstant(alternate, conType)
      ) {
        resType = conType
      } else if (
        ['B', 'S', 'C'].includes(altType) &&
        conType === 'I' &&
        isNarrowableConstant(consequent, altType)
      ) {
        resType = altType
      } else {
        resType = binaryPromotion(conType, altType)
      }
    }
    // JLS 15.25.3: the type of a reference conditional is the least upper bound of its operands'
    // types, and the null operand takes the type of the other one
    if (conType !== altType) {
      // a class type is a descriptor (`LA;`), or just the name (`A`) for a `new A()`
      const isClassType = (type: string) =>
        type.length > 1 && !type.startsWith('[') && type !== EMPTY_TYPE
      if (conType === EMPTY_TYPE && !isNumeric(altType)) {
        resType = altType
      } else if (altType === EMPTY_TYPE && !isNumeric(conType)) {
        resType = conType
      } else if (isClassType(conType) && isClassType(altType) && !isNumeric(resType)) {
        const conClass = classNameOf(conType)
        const altClass = classNameOf(altType)
        if (cg.symbolTable.classReaches(altClass, conClass) === true) {
          resType = conType
        } else if (cg.symbolTable.classReaches(conClass, altClass) === true) {
          resType = altType
        } else {
          resType = `L${commonSuperclass([conClass, altClass], cg)};`
        }
      }
    }
    const convertible = isNumeric(resType) && isNumeric(conType) && isNumeric(altType)

    const conRes = compile(consequent, cg)
    const conSize = conRes.stackSize
    const conChange = convertible
      ? handleImplicitTypeConversion(conType, resType, cg, consequent)
      : 0
    maxStack = Math.max(maxStack, conSize, conSize + conChange, slotsOf(resType))

    const endLabel = cg.generateNewLabel()
    cg.addBranchInstr(OPCODE.GOTO, endLabel)

    elseLabel.offset = cg.code.length
    const { stackSize: altSize } = compile(alternate, cg)
    const altChange = convertible
      ? handleImplicitTypeConversion(altType, resType, cg, alternate)
      : 0
    maxStack = Math.max(maxStack, altSize, altSize + altChange)
    endLabel.offset = cg.code.length

    return { stackSize: maxStack, resultType: resType }
  },

  LogicalExpression: (node: Node, cg: CodeGenerator) => {
    // JLS 15.23, 15.24: both operands of && and || must be boolean or Boolean
    const assertBooleanOperands = (op: string, leftType: string, rightType: string) => {
      if (!isBooleanType(leftType) || !isBooleanType(rightType)) {
        throw new BadOperandTypesError(
          op,
          typeNameInMessage(leftType),
          typeNameInMessage(rightType)
        )
      }
    }

    const f = (node: Node, targetLabel: Label, onTrue: boolean): CompileResult => {
      if (node.kind === 'Literal') {
        const {
          literalType: { kind: kind, value: value }
        } = node
        const boolValue = value === 'true'
        if (kind === 'BooleanLiteral') {
          if (onTrue === boolValue) {
            cg.addBranchInstr(OPCODE.GOTO, targetLabel)
          }
          return { stackSize: 0, resultType: cg.symbolTable.generateFieldDescriptor('boolean') }
        } else {
          // not a boolean, so a type error for an operand of && or ||; report its real type
          return { stackSize: 0, resultType: getExpressionType(node, cg) }
        }
      }

      // `!x` is the only prefix operator that can produce a boolean
      if (node.kind === 'PrefixExpression' && node.operator === '!') {
        const { expression: expr } = node
        const operand = f(expr, targetLabel, !onTrue)
        if (!isBooleanType(operand.resultType)) {
          throw new BadOperandTypeError('!', typeNameInMessage(operand.resultType))
        }
        return {
          stackSize: operand.stackSize,
          resultType: cg.symbolTable.generateFieldDescriptor('boolean')
        }
      }

      if (node.kind === 'BinaryExpression') {
        const { left: left, right: right, operator: op } = node
        let l: CompileResult = { stackSize: 0, resultType: EMPTY_TYPE }
        let r: CompileResult = { stackSize: 0, resultType: EMPTY_TYPE }
        if (op === '&&') {
          if (onTrue) {
            const falseLabel = cg.generateNewLabel()
            l = f(left, falseLabel, false)
            r = f(right, targetLabel, true)
            falseLabel.offset = cg.code.length
          } else {
            l = f(left, targetLabel, false)
            r = f(right, targetLabel, false)
          }
          assertBooleanOperands(op, l.resultType, r.resultType)
          return {
            stackSize: Math.max(
              l.stackSize,
              1 + (['D', 'J'].includes(l.resultType) ? 1 : 0) + r.stackSize
            ),
            resultType: cg.symbolTable.generateFieldDescriptor('boolean')
          }
        } else if (op === '||') {
          if (onTrue) {
            l = f(left, targetLabel, true)
            r = f(right, targetLabel, true)
          } else {
            const falseLabel = cg.generateNewLabel()
            l = f(left, falseLabel, true)
            r = f(right, targetLabel, false)
            falseLabel.offset = cg.code.length
          }
          assertBooleanOperands(op, l.resultType, r.resultType)
          return {
            stackSize: Math.max(
              l.stackSize,
              1 + (['D', 'J'].includes(l.resultType) ? 1 : 0) + r.stackSize
            ),
            resultType: cg.symbolTable.generateFieldDescriptor('boolean')
          }
        } else if (op in reverseLogicalOp) {
          return compileComparison(left, right, op, onTrue, targetLabel, cg)
        }
      }

      const res = compile(node, cg)
      // a Boolean operand is unboxed (JLS 15.23, 15.24); the result type stays the declared one
      if (res.resultType === 'Ljava/lang/Boolean;') unboxIfWrapper(res.resultType, cg)
      cg.addBranchInstr(onTrue ? OPCODE.IFNE : OPCODE.IFEQ, targetLabel)
      return res
    }
    return f(node, cg.labels[cg.labels.length - 1], false)
  },

  CastExpression: (node: Node, cg: CodeGenerator) => {
    const { castType: ct, expression: expr, isPrimitiveCast: b } = node as CastExpression
    if (b) {
      const res = compile(expr, cg)
      let { stackSize: size, resultType } = res

      // JLS 5.5: casting a reference to a primitive is either an unboxing conversion (from the
      // matching wrapper, optionally followed by widening) or a narrowing reference conversion
      // to the primitive's wrapper class (from any of its superclasses, e.g. Object or Number)
      // followed by unboxing.
      const targetPrimitive =
        ct === 'boolean' ? 'Z' : Object.keys(PRIMITIVE_NAMES).find(k => PRIMITIVE_NAMES[k] === ct)
      if (resultType in WRAPPER_DESCRIPTOR_TO_PRIMITIVE) {
        const unboxed = WRAPPER_DESCRIPTOR_TO_PRIMITIVE[resultType]
        if (unboxed !== targetPrimitive && !isWideningPrimitive(unboxed, targetPrimitive ?? '')) {
          throw new Error(`Cannot cast ${resultType} to ${ct}`)
        }
        resultType = unboxIfWrapper(resultType, cg)
        size = Math.max(size, slotsOf(resultType))
      } else if (targetPrimitive && resultType.startsWith('L')) {
        const wrapperClass = PRIMITIVE_WRAPPERS[targetPrimitive]
        if (isSubclassOf(wrapperClass, resultType.slice(1, -1), cg) !== true) {
          throw new Error(`Cannot cast ${resultType} to ${ct}`)
        }
        cg.code.push(OPCODE.CHECKCAST, 0, cg.constantPoolManager.indexClassInfo(wrapperClass))
        resultType = unboxIfWrapper(`L${wrapperClass};`, cg)
        size = Math.max(size, slotsOf(resultType))
      }

      if ((ct === 'boolean') !== (resultType === 'Z') && resultType !== EMPTY_TYPE) {
        throw new Error(`Cannot cast ${resultType} to ${ct}`)
      }
      if (resultType.startsWith('L') || resultType.startsWith('[')) {
        throw new Error(`Cannot cast ${resultType} to ${ct}`)
      }
      if (ct === 'boolean') {
        return { stackSize: size, resultType: 'Z' }
      }

      // byte, short, char and int all live on the operand stack as an int
      const rt = ['B', 'S', 'C'].includes(resultType) ? 'I' : resultType
      const convert = (opcodes: { [from: string]: OPCODE }) => {
        if (rt in opcodes) cg.code.push(opcodes[rt])
      }
      switch (ct) {
        case 'double':
          convert({ F: OPCODE.F2D, J: OPCODE.L2D, I: OPCODE.I2D })
          return { stackSize: Math.max(size, 2), resultType: 'D' }
        case 'float':
          convert({ D: OPCODE.D2F, J: OPCODE.L2F, I: OPCODE.I2F })
          return { stackSize: Math.max(size, 1), resultType: 'F' }
        case 'long':
          convert({ D: OPCODE.D2L, F: OPCODE.F2L, I: OPCODE.I2L })
          return { stackSize: Math.max(size, 2), resultType: 'J' }
        case 'int':
        case 'byte':
        case 'short':
        case 'char': {
          convert({ D: OPCODE.D2I, F: OPCODE.F2I, J: OPCODE.L2I })
          // narrowing from floating point/long to byte, short or char goes via int
          if (ct === 'byte') cg.code.push(OPCODE.I2B)
          else if (ct === 'short') cg.code.push(OPCODE.I2S)
          else if (ct === 'char') cg.code.push(OPCODE.I2C)
          const resultType = { int: 'I', byte: 'B', short: 'S', char: 'C' }[ct]
          return { stackSize: Math.max(size, 1), resultType }
        }
      }
      throw new Error(`Unsupported cast to ${ct}`)
    }

    // Reference cast (JLS 5.5): the result has the cast type
    const res = compile(expr, cg)
    let target: string
    try {
      target = cg.symbolTable.generateFieldDescriptor(ct)
    } catch (e) {
      // Class not known to the symbol table: fall back to the name as written
      const dims = (ct.match(/\[/g) || []).length
      const base = dims > 0 ? ct.slice(0, ct.indexOf('[')) : ct
      target = '['.repeat(dims) + 'L' + (base.includes('/') ? base : base.replace(/\./g, '/')) + ';'
    }
    if (res.resultType.length === 1) {
      // primitive operand: boxing, followed by widening reference conversion if needed
      if (target === 'Ljava/lang/String;') {
        throw new Error(`Cannot cast ${res.resultType} to ${ct}`)
      }
      const change = handleImplicitTypeConversion(res.resultType, target, cg)
      return {
        stackSize: Math.max(res.stackSize, res.stackSize + change, 1),
        resultType: target
      }
    }
    assertReferenceCastIsLegal(res.resultType, target, cg)
    // Upcasts (and identity casts) are always safe, so only downcasts need a runtime check
    if (
      res.resultType !== target &&
      target !== 'Ljava/lang/Object;' &&
      !areClassTypesCompatible(res.resultType, target, cg)
    ) {
      const className = target.startsWith('[') ? target : target.slice(1, -1)
      cg.code.push(OPCODE.CHECKCAST, 0, cg.constantPoolManager.indexClassInfo(className))
    }
    return { stackSize: res.stackSize, resultType: target }
  },

  ArrayCreationExpression: (node: Node, cg: CodeGenerator) => {
    const { elementType, dimensionExpressions, dims, initializer } = node as unknown as {
      elementType: string
      dimensionExpressions?: Node[]
      dims: string
      initializer?: any[]
    }
    // Multidimensional arrays are not supported: only `new T[size]` and `new T[] {...}`
    const isOneDimensional = initializer
      ? dims === '[]'
      : dimensionExpressions?.length === 1 && dims === ''
    if (!isOneDimensional) {
      throw new ConstructNotSupportedError('multidimensional array creation')
    }

    const arrayTypeName = elementType + '[]'
    const arrayDescriptor = cg.symbolTable.generateFieldDescriptor(arrayTypeName)

    // `new T[] {a, b, c}` (JLS 15.10.1)
    if (initializer) {
      return {
        stackSize: compileArrayInitializer(initializer, arrayTypeName, cg),
        resultType: arrayDescriptor
      }
    }

    // `new T[size]`: the size undergoes unary numeric promotion and must be an int (JLS 15.10.1)
    const sizeExpression = (dimensionExpressions as Node[])[0]
    const size = compile(sizeExpression, cg)
    const primitive = WRAPPER_DESCRIPTOR_TO_PRIMITIVE[size.resultType] ?? size.resultType
    if (['J', 'F', 'D'].includes(primitive)) {
      throw new LossyConversionError(describeType(primitive), 'int')
    }
    if (primitive.length !== 1 || !'BSCI'.includes(primitive)) {
      throw new InconvertibleTypesError(typeNameInMessage(size.resultType), 'int')
    }
    unboxIfWrapper(size.resultType, cg)

    const elementDescriptor = arrayDescriptor.slice(1)
    if (elementDescriptor in arrayTypeCode) {
      cg.code.push(OPCODE.NEWARRAY, arrayTypeCode[elementDescriptor])
    } else {
      cg.code.push(
        OPCODE.ANEWARRAY,
        0,
        cg.constantPoolManager.indexClassInfo(classNameOf(elementDescriptor))
      )
    }
    return { stackSize: Math.max(size.stackSize, 1), resultType: arrayDescriptor }
  },

  ClassInstanceCreationExpression: (node: Node, cg: CodeGenerator) => {
    const { identifier: id, argumentList: argLst } = node as ClassInstanceCreationExpression
    let maxStack = 2

    let instantiatedClassName = id
    try {
      const classInfo = cg.symbolTable.queryClass(id)
      instantiatedClassName = classInfo.name
      // JLS 15.9.1: an abstract class (or an interface) cannot be instantiated
      if (classInfo.accessFlags & (ACC_ABSTRACT | ACC_INTERFACE)) {
        throw new AbstractClassInstantiationError(id.replace(/\//g, '.'))
      }
      if (classInfo.isEnum) {
        throw new EnumInstantiationError(id.replace(/\//g, '.'))
      }
    } catch (e) {
      if (e instanceof AbstractClassInstantiationError || e instanceof EnumInstantiationError) {
        throw e
      }
      instantiatedClassName = id.includes('/') ? id : id.replace(/\./g, '/')
    }
    cg.code.push(
      OPCODE.NEW,
      0,
      cg.constantPoolManager.indexClassInfo(instantiatedClassName),
      OPCODE.DUP
    )

    const methodInfos = cg.symbolTable.queryMethod('<init>') as MethodInfos
    const parseParams = (descriptor: string) =>
      descriptor
        .slice(1, descriptor.indexOf(')'))
        .match(/(\[+[BCDFIJSZ])|(\[+L[^;]+;)|[BCDFIJSZ]|L[^;]+;/g) || []

    // Pick the constructor applicable to the argument types (JLS 15.12.2: identity or widening
    // conversions only), preferring an exact match and then the most specific one.
    const argTypes = argLst.map(x => getExpressionType(x, cg))
    let applicable: MethodInfos = []
    for (const isApplicable of [isSubtype, isLooselyInvocable]) {
      applicable = methodInfos.filter(m => {
        if (m.className !== instantiatedClassName) return false
        const params = parseParams(m.typeDescriptor)
        return (
          params.length === argTypes.length &&
          params.every((p, i) => isApplicable(argTypes[i], p, cg))
        )
      })
      if (applicable.length > 0) break
    }
    const isExact = (m: (typeof applicable)[number]) =>
      parseParams(m.typeDescriptor).every((p, i) => argTypes[i] === p)
    const isMoreSpecific = (m: (typeof applicable)[number], other: (typeof applicable)[number]) => {
      const mp = parseParams(m.typeDescriptor)
      const op = parseParams(other.typeDescriptor)
      return mp.every((p, i) => p === op[i] || isSubtype(p, op[i], cg))
    }
    const chosen =
      applicable.find(isExact) ?? applicable.find(m => applicable.every(o => isMoreSpecific(m, o)))

    if (chosen) {
      cg.recordThrown(chosen.exceptions)
      const params = parseParams(chosen.typeDescriptor)
      // the new object is on the stack twice (NEW, DUP) below the arguments; a long or double
      // argument takes two slots
      let pushedSlots = 2
      argLst.forEach((x, i) => {
        const argCompileResult = compile(x, cg)
        const conv = handleImplicitTypeConversion(argCompileResult.resultType, params[i], cg)
        maxStack = Math.max(
          maxStack,
          pushedSlots + argCompileResult.stackSize + conv,
          pushedSlots + slotsOf(params[i])
        )
        pushedSlots += slotsOf(params[i])
      })
      const method = cg.constantPoolManager.indexMethodrefInfo(
        chosen.className,
        chosen.name,
        chosen.typeDescriptor
      )
      cg.code.push(OPCODE.INVOKESPECIAL, 0, method)
      return { stackSize: maxStack, resultType: instantiatedClassName }
    }

    // No applicable constructor found: fall back to matching the raw argument descriptor.
    const rawArgTypes: Array<UnannType> = []
    let rawPushedSlots = 2
    argLst.forEach(x => {
      const argCompileResult = compile(x, cg)
      maxStack = Math.max(maxStack, rawPushedSlots + argCompileResult.stackSize)
      rawArgTypes.push(argCompileResult.resultType)
      rawPushedSlots += slotsOf(argCompileResult.resultType)
    })
    const argDescriptor = '(' + rawArgTypes.join('') + ')'
    for (let i = 0; i < methodInfos.length; i++) {
      const methodInfo = methodInfos[i]
      if (
        methodInfo.typeDescriptor.includes(argDescriptor) &&
        methodInfo.className == instantiatedClassName
      ) {
        cg.recordThrown(methodInfo.exceptions)
        const method = cg.constantPoolManager.indexMethodrefInfo(
          methodInfo.className,
          methodInfo.name,
          methodInfo.typeDescriptor
        )
        cg.code.push(OPCODE.INVOKESPECIAL, 0, method)
        break
      }
    }

    return { stackSize: maxStack, resultType: instantiatedClassName }
  },

  ThisExpression: (node: Node, cg: CodeGenerator) => {
    if (cg.currentMethodIsStatic) {
      throw new NonStaticReferenceInStaticContextError('variable', 'this')
    }
    cg.code.push(OPCODE.ALOAD, 0)
    return { stackSize: 1, resultType: `L${cg.currentClass};` }
  },

  ArrayAccess: (node: Node, cg: CodeGenerator) => {
    const n = node as ArrayAccess
    const { stackSize: size1, resultType: arrayType } = compile(n.primary, cg)
    const arrayElemType = arrayType.slice(1)
    const size2 = compile(n.expression, cg).stackSize
    cg.code.push(arrayElemType in arrayLoadOp ? arrayLoadOp[arrayElemType] : OPCODE.AALOAD)

    return { stackSize: size1 + size2, resultType: arrayElemType }
  },

  ExpressionStatement: (node: Node, cg: CodeGenerator) => {
    const { stmtExp } = node as ExpressionStatement
    if (stmtExp.kind === 'PrefixExpression' || stmtExp.kind === 'PostfixExpression') {
      return codeGenerators['IncrementDecrementExpression'](stmtExp, cg)
    }
    const res = compile(stmtExp, cg)
    // A call or an instantiation leaves its value on the stack, which a statement discards. (A
    // void call has the type V, and an assignment, which leaves nothing, the empty type.)
    if (res.resultType !== EMPTY_TYPE && res.resultType !== 'V') {
      cg.code.push(slotsOf(res.resultType) === 2 ? OPCODE.POP2 : OPCODE.POP)
    }
    return res
  },

  MethodInvocation: (node: Node, cg: CodeGenerator) => {
    const n = node as MethodInvocation
    let maxStack = 1
    let resultType = EMPTY_TYPE
    let candidateMethods: MethodInfos = []
    let unqualifiedCall = false

    // `super.f()` calls the superclass's method; `super.field.f()` is a call on a field instead
    const isSuperCall = n.identifier.startsWith('super.') && !n.identifier.slice(6).includes('.')

    // --- Handle super. calls ---
    if (isSuperCall) {
      candidateMethods = cg.symbolTable.queryMethod(n.identifier.slice(6)) as MethodInfos
      const parentClass = cg.symbolTable.queryClass(cg.currentClass).parentClassName
      candidateMethods = parentClass ? methodsOfClass(candidateMethods, parentClass, cg) : []
      cg.code.push(OPCODE.ALOAD, 0)
    }
    // --- Handle qualified calls (e.g. System.out.println or p.show) ---
    else if (n.identifier.includes('.')) {
      const lastDot = n.identifier.lastIndexOf('.')
      const receiverStr = n.identifier.slice(0, lastDot)

      if (receiverStr === 'this') {
        candidateMethods = cg.symbolTable.queryMethod(n.identifier.slice(5)) as MethodInfos
        candidateMethods = methodsOfClass(candidateMethods, cg.currentClass, cg)
        cg.code.push(OPCODE.ALOAD, 0)
      } else {
        const recvRes = compile({ kind: 'ExpressionName', name: receiverStr }, cg)
        maxStack = Math.max(maxStack, recvRes.stackSize)
        candidateMethods = cg.symbolTable.queryMethod(n.identifier).pop() as MethodInfos
      }
    }
    // --- Handle unqualified calls ---
    else {
      candidateMethods = cg.symbolTable.queryMethod(n.identifier) as MethodInfos
      unqualifiedCall = true
    }

    // Filter candidate methods by matching the argument list.
    const argDescs = n.argumentList.map(arg => getExpressionType(arg, cg))
    let methodMatches: MethodInfos = []

    // JLS 15.12.2: first look for methods applicable without boxing/unboxing (strict), and only
    // if there are none, allow boxing/unboxing (loose).
    for (const isApplicable of [isSubtype, isLooselyInvocable]) {
      methodMatches = candidateMethods.filter(m => {
        const fullDesc = m.typeDescriptor // e.g., "(Ljava/lang/String;C)V"
        const paramPart = fullDesc.slice(1, fullDesc.indexOf(')'))
        const params = paramPart.match(/(\[+[BCDFIJSZ])|(\[+L[^;]+;)|[BCDFIJSZ]|L[^;]+;/g) || []
        return (
          params.length === argDescs.length &&
          params.every((param, i) => isApplicable(argDescs[i], param, cg))
        )
      })
      if (methodMatches.length > 0) break
    }
    if (methodMatches.length === 0) {
      throw new NoMethodMatchingSignatureError(n.identifier + argDescs.join(','))
    }

    // Overload resolution (simple: choose first, or refine if needed)
    let selectedMethod = methodMatches[0]
    if (methodMatches.length > 1) {
      for (let i = 1; i < methodMatches.length; i++) {
        const currParams =
          selectedMethod.typeDescriptor
            .slice(1, selectedMethod.typeDescriptor.indexOf(')'))
            .match(/(\[+[BCDFIJSZ])|(\[+L[^;]+;)|[BCDFIJSZ]|L[^;]+;/g) || []
        const candParams =
          methodMatches[i].typeDescriptor
            .slice(1, methodMatches[i].typeDescriptor.indexOf(')'))
            .match(/(\[+[BCDFIJSZ])|(\[+L[^;]+;)|[BCDFIJSZ]|L[^;]+;/g) || []
        if (
          candParams
            .map((p, idx) => isSubtype(p, currParams[idx], cg))
            .reduce((a, b) => a && b, true)
        ) {
          selectedMethod = methodMatches[i]
        } else if (
          !currParams
            .map((p, idx) => isSubtype(p, candParams[idx], cg))
            .reduce((a, b) => a && b, true)
        ) {
          throw new AmbiguousMethodCallError(n.identifier + argDescs.join(','))
        }
      }
    }

    // the call can throw the exceptions in the method's throws clause (JLS 11.2.1)
    cg.recordThrown(selectedMethod.exceptions)

    if (unqualifiedCall && !(selectedMethod.accessFlags & FIELD_FLAGS.ACC_STATIC)) {
      if (cg.currentMethodIsStatic) {
        throw new NonStaticReferenceInStaticContextError('method', selectedMethod.name)
      }
      cg.code.push(OPCODE.ALOAD, 0)
    }

    // Compile each argument.
    const fullDescriptor = selectedMethod.typeDescriptor
    const paramPart = fullDescriptor.slice(1, fullDescriptor.indexOf(')'))
    const params = paramPart.match(/(\[+[BCDFIJSZ])|(\[+L[^;]+;)|[BCDFIJSZ]|L[^;]+;/g) || []
    // the receiver takes a slot (an over-estimate for a static method), and a long or double
    // argument takes two slots
    let pushedSlots = 1
    n.argumentList.forEach((arg, i) => {
      const argRes = compile(arg, cg)
      const conv = handleImplicitTypeConversion(argRes.resultType, params[i] || '', cg)
      maxStack = Math.max(
        maxStack,
        pushedSlots + argRes.stackSize + conv,
        pushedSlots + slotsOf(params[i] || '')
      )
      pushedSlots += slotsOf(params[i] || '')
    })

    // Emit the method call.
    const isStatic = (selectedMethod.accessFlags & METHOD_FLAGS.ACC_STATIC) !== 0
    if (!isSuperCall && isInterfaceClass(selectedMethod.className, cg)) {
      // a method declared by an interface is referenced through an InterfaceMethodref
      const methodRef = cg.constantPoolManager.indexInterfaceMethodrefInfo(
        selectedMethod.className,
        selectedMethod.name,
        selectedMethod.typeDescriptor
      )
      if (isStatic) {
        cg.code.push(OPCODE.INVOKESTATIC, 0, methodRef)
      } else {
        // invokeinterface takes the argument count (including the receiver) and a zero byte
        const argumentSlots = (params as string[]).reduce(
          (slots: number, param: string) => slots + slotsOf(param),
          1
        )
        cg.code.push(OPCODE.INVOKEINTERFACE, 0, methodRef, argumentSlots, 0)
      }
    } else {
      const methodRef = cg.constantPoolManager.indexMethodrefInfo(
        selectedMethod.className,
        selectedMethod.name,
        selectedMethod.typeDescriptor
      )
      if (isSuperCall) {
        cg.code.push(OPCODE.INVOKESPECIAL, 0, methodRef)
      } else {
        cg.code.push(isStatic ? OPCODE.INVOKESTATIC : OPCODE.INVOKEVIRTUAL, 0, methodRef)
      }
    }
    resultType = selectedMethod.typeDescriptor.slice(selectedMethod.typeDescriptor.indexOf(')') + 1)
    maxStack = Math.max(maxStack, pushedSlots, slotsOf(resultType))
    return { stackSize: maxStack, resultType: resultType }
  },

  Assignment: (node: Node, cg: CodeGenerator) => {
    const { left: left, operator: op, right: right } = node as Assignment

    if (op !== '=') {
      const subExpr: BinaryExpression = {
        kind: 'BinaryExpression',
        left: left,
        right: right,
        operator: op.slice(0, op.length - 1) as BinaryOperator
      }
      // JLS 15.26.2: `E1 op= E2` is `E1 = (T) ((E1) op (E2))`, where T is the type of E1.
      const lhsType = getExpressionType(left, cg)
      const newAssignmentNode: Assignment = {
        kind: 'Assignment',
        left: left,
        operator: '=',
        right:
          lhsType in PRIMITIVE_NAMES
            ? {
                kind: 'CastExpression',
                castType: PRIMITIVE_NAMES[lhsType],
                expression: subExpr,
                isPrimitiveCast: true
              }
            : subExpr
      }
      return compile(newAssignmentNode, cg)
    }

    let maxStack = 0
    const lhs: Node = left

    if (lhs.kind === 'ArrayAccess') {
      const { stackSize: size1, resultType: arrayType } = compile(lhs.primary, cg)
      const size2 = compile(lhs.expression, cg).stackSize
      const { stackSize: rhsSize, resultType: rhsType } = compile(right, cg)

      const arrayElemType = arrayType.slice(1)
      const stackSizeChange = handleImplicitTypeConversion(rhsType, arrayElemType, cg, right)
      maxStack = Math.max(maxStack, size1 + size2 + rhsSize + stackSizeChange)
      cg.code.push(arrayElemType in arrayStoreOp ? arrayStoreOp[arrayElemType] : OPCODE.AASTORE)
    } else if (
      lhs.kind === 'ExpressionName' &&
      !Array.isArray(cg.symbolTable.queryVariable(lhs.name))
    ) {
      const info = cg.symbolTable.queryVariable(lhs.name) as VariableInfo
      const { stackSize: rhsSize, resultType: rhsType } = compile(right, cg)
      const stackSizeChange = handleImplicitTypeConversion(rhsType, info.typeDescriptor, cg, right)
      maxStack = Math.max(maxStack, 1 + rhsSize + stackSizeChange)
      cg.code.push(
        info.typeDescriptor in normalStoreOp ? normalStoreOp[info.typeDescriptor] : OPCODE.ASTORE,
        info.index
      )
    } else {
      const infos = cg.symbolTable.queryVariable(lhs.name) as Array<SymbolInfo>
      const fieldInfo = infos[infos.length - 1] as FieldInfo
      const field = cg.constantPoolManager.indexFieldrefInfo(
        fieldInfo.parentClassName,
        fieldInfo.name,
        fieldInfo.typeDescriptor
      )

      // Push the object whose field is assigned: nothing for a static field, `this` for a field
      // named without a qualifier, otherwise the value of the expression before the last dot
      // (a variable, `this`, or a longer chain such as `car.engine`)
      if (!(fieldInfo.accessFlags & FIELD_FLAGS.ACC_STATIC)) {
        const lastDot = lhs.name.lastIndexOf('.')
        const receiver = lastDot < 0 ? 'this' : lhs.name.slice(0, lastDot)
        if (lastDot < 0 && cg.currentMethodIsStatic) {
          throw new NonStaticReferenceInStaticContextError('field', fieldInfo.name)
        }
        if (receiver === 'this' || receiver === 'super') {
          cg.code.push(OPCODE.ALOAD, 0)
        } else {
          const receiverRes = compile({ kind: 'ExpressionName', name: receiver }, cg)
          maxStack = Math.max(maxStack, receiverRes.stackSize)
        }
        maxStack += 1
      }

      let rhsSize: number
      let stackSizeChange = 0
      if (Array.isArray(right)) {
        // `T[] f = {...}`: only reachable from a field's initialiser
        rhsSize = compileArrayInitializer(right, fieldInfo.typeName, cg)
      } else {
        const rhs = compile(right, cg)
        rhsSize = rhs.stackSize
        stackSizeChange = handleImplicitTypeConversion(
          rhs.resultType,
          fieldInfo.typeDescriptor,
          cg,
          right
        )
      }

      maxStack = Math.max(maxStack, maxStack + rhsSize + stackSizeChange)
      cg.code.push(
        fieldInfo.accessFlags & FIELD_FLAGS.ACC_STATIC ? OPCODE.PUTSTATIC : OPCODE.PUTFIELD,
        0,
        field
      )
    }

    return { stackSize: maxStack, resultType: EMPTY_TYPE }
  },

  BinaryExpression: (node: Node, cg: CodeGenerator) => {
    const { left: left, right: right, operator: op } = node as BinaryExpression
    if (op === '&&' || op === '||') {
      // LogicalExpression jumps to the most recently created label when the condition is false
      const falseLabel = cg.generateNewLabel()
      const res = codeGenerators['LogicalExpression'](node, cg)
      const endLabel = cg.generateNewLabel()
      cg.code.push(OPCODE.ICONST_1)
      cg.addBranchInstr(OPCODE.GOTO, endLabel)
      falseLabel.offset = cg.code.length
      cg.code.push(OPCODE.ICONST_0)
      endLabel.offset = cg.code.length
      return { stackSize: Math.max(res.stackSize, 1), resultType: res.resultType }
    }
    if (op in reverseLogicalOp) {
      const falseLabel = cg.generateNewLabel()
      const endLabel = cg.generateNewLabel()
      const res = compileComparison(left, right, op, false, falseLabel, cg)
      cg.code.push(OPCODE.ICONST_1)
      cg.addBranchInstr(OPCODE.GOTO, endLabel)
      falseLabel.offset = cg.code.length
      cg.code.push(OPCODE.ICONST_0)
      endLabel.offset = cg.code.length
      return res
    }

    const leftCompiled = compile(left, cg)
    // Unbox a wrapper operand to its primitive before arithmetic / comparison.
    const leftType = unboxIfWrapper(leftCompiled.resultType, cg)
    const isString = (type: string) => type === 'Ljava/lang/String;'

    if (op === '+' && (isString(leftType) || isString(getExpressionType(right, cg)))) {
      // String concatenation: each operand is converted to a String as soon as it is on the stack
      if (!isString(leftType)) {
        generateStringConversion(leftType, cg)
      }
      const rightCompiled = compile(right, cg)
      const rightType = unboxIfWrapper(rightCompiled.resultType, cg)
      if (!isString(rightType)) {
        generateStringConversion(rightType, cg)
      }

      // Invoke `String.concat` for concatenation
      const concatMethodIndex = cg.constantPoolManager.indexMethodrefInfo(
        'java/lang/String',
        'concat',
        '(Ljava/lang/String;)Ljava/lang/String;'
      )
      cg.code.push(OPCODE.INVOKEVIRTUAL, 0, concatMethodIndex)

      return {
        stackSize: Math.max(leftCompiled.stackSize, 1 + rightCompiled.stackSize),
        resultType: 'Ljava/lang/String;'
      }
    }

    const insertConversionIndex = cg.code.length
    cg.code.push(OPCODE.NOP)
    const rightCompiled = compile(right, cg)
    const rightType = unboxIfWrapper(rightCompiled.resultType, cg)

    // JLS 15.19, 15.17-15.18, 15.22: shifts need integral operands, arithmetic needs numeric
    // operands, and bitwise operators need operands that are both integral or both boolean.
    const isIntegral = (t: string) => t === 'J' || isIntLike(t)
    const isShiftOp = op === '<<' || op === '>>' || op === '>>>'
    const isBitwiseOp = op === '&' || op === '|' || op === '^'
    const operandsAreValid = isShiftOp
      ? isIntegral(leftType) && isIntegral(rightType)
      : isBitwiseOp
        ? (isIntegral(leftType) && isIntegral(rightType)) || (leftType === 'Z' && rightType === 'Z')
        : isNumeric(leftType) && isNumeric(rightType)
    if (!operandsAreValid) {
      throw new BadOperandTypesError(op, describeType(leftType), describeType(rightType))
    }

    let finalType = leftType
    let size1 = Math.max(leftCompiled.stackSize, slotsOf(leftType))
    let size2 = Math.max(rightCompiled.stackSize, slotsOf(rightType))

    if (isNumeric(leftType) && isNumeric(rightType)) {
      const isShift = isShiftOp
      // Shift operands are promoted separately (JLS 5.6.1); the result has the left type.
      const promoted = isShift
        ? binaryPromotion(leftType, 'I')
        : binaryPromotion(leftType, rightType)
      const leftConversion = wideningOpcode(leftType, promoted)
      if (leftConversion !== undefined) cg.code[insertConversionIndex] = leftConversion
      if (isShift) {
        // the shift distance is always an int on the stack
        if (rightType === 'J') cg.code.push(OPCODE.L2I)
        size2 = Math.max(rightCompiled.stackSize, 1)
      } else {
        const rightConversion = wideningOpcode(rightType, promoted)
        if (rightConversion !== undefined) cg.code.push(rightConversion)
        size2 = Math.max(rightCompiled.stackSize, slotsOf(promoted))
      }
      size1 = Math.max(leftCompiled.stackSize, slotsOf(promoted))
      finalType = promoted
    }

    // Perform the operation
    switch (finalType) {
      case 'D':
        cg.code.push(doubleBinaryOp[op])
        break
      case 'F':
        cg.code.push(floatBinaryOp[op])
        break
      case 'I':
      case 'Z':
        cg.code.push(intBinaryOp[op])
        break
      case 'J':
        cg.code.push(longBinaryOp[op])
        break
    }

    return {
      stackSize: Math.max(size1, slotsOf(finalType) + size2),
      resultType: finalType
    }
  },

  IncrementDecrementExpression: (node: Node, cg: CodeGenerator) => {
    // handle cases of ++x, x++, x--, --x that do not add object to operand stack
    if (node.kind === 'PrefixExpression' || node.kind === 'PostfixExpression') {
      // JLS 15.14, 15.15.1, 15.15.2: the operand must be a variable of a numeric type, or of
      // the wrapper class of one
      const operandType = getExpressionType(node.expression, cg)
      const primitive = WRAPPER_DESCRIPTOR_TO_PRIMITIVE[operandType] ?? operandType
      if (primitive.length !== 1 || !'BSCIJFD'.includes(primitive)) {
        throw new BadOperandTypeError(node.operator, typeNameInMessage(operandType))
      }

      const left = node.expression as LeftHandSide
      const assignment: Assignment =
        operandType in WRAPPER_DESCRIPTOR_TO_PRIMITIVE
          ? {
              // x = (P) (x + 1), which the assignment boxes again (JLS 15.14.2)
              kind: 'Assignment',
              left: left,
              operator: '=',
              right: {
                kind: 'CastExpression',
                castType: PRIMITIVE_NAMES[primitive],
                expression: {
                  kind: 'BinaryExpression',
                  left: node.expression,
                  right: createIntLiteralNode(1),
                  operator: node.operator === '++' ? '+' : '-'
                },
                isPrimitiveCast: true
              }
            }
          : {
              kind: 'Assignment',
              left: left,
              operator: node.operator === '++' ? '+=' : '-=',
              right: createIntLiteralNode(1)
            }
      return compile(assignment, cg)
    }
    return { stackSize: 0, resultType: EMPTY_TYPE }
  },

  PrefixExpression: (node: Node, cg: CodeGenerator) => {
    const { operator: op, expression: expr } = node as PrefixExpression
    if (op === '++' || op === '--') {
      // increment/decrement then load
      const res = codeGenerators['IncrementDecrementExpression'](node, cg)
      const loadRes = compile(expr, cg)
      res.stackSize = Math.max(res.stackSize, loadRes.stackSize)
      res.resultType = loadRes.resultType
      return res
    }

    const compileResult = compile(expr, cg)
    if (op === '-' || op === '+' || op === '~') {
      // JLS 15.15.3-15.15.5: the operand is unboxed if needed and must be numeric (integral for
      // ~); unary numeric promotion (JLS 5.6.1) turns byte, short and char into int
      const operandType = compileResult.resultType
      const primitive = unboxIfWrapper(operandType, cg)
      const allowed = op === '~' ? 'BSCIJ' : 'BSCIJFD'
      if (primitive.length !== 1 || !allowed.includes(primitive)) {
        throw new BadOperandTypeError(op, typeNameInMessage(operandType))
      }
      compileResult.resultType = ['B', 'S', 'C'].includes(primitive) ? 'I' : primitive
      compileResult.stackSize = Math.max(compileResult.stackSize, slotsOf(primitive))
    }
    if (op === '-') {
      const negationOpcodes: { [type: string]: OPCODE } = {
        I: OPCODE.INEG, // Integer negation
        J: OPCODE.LNEG, // Long negation
        F: OPCODE.FNEG, // Float negation
        D: OPCODE.DNEG // Double negation
      }
      cg.code.push(negationOpcodes[compileResult.resultType])
    } else if (op === '~') {
      if (compileResult.resultType === 'J') {
        cg.code.push(OPCODE.LCONST_1, OPCODE.LNEG, OPCODE.LXOR)
        compileResult.stackSize = Math.max(compileResult.stackSize, 4)
      } else {
        cg.code.push(OPCODE.ICONST_M1, OPCODE.IXOR)
        compileResult.stackSize = Math.max(compileResult.stackSize, 2)
      }
    } else if (op === '!') {
      if (!isBooleanType(compileResult.resultType)) {
        throw new BadOperandTypeError('!', typeNameInMessage(compileResult.resultType))
      }
      // a Boolean operand is unboxed first
      compileResult.resultType = unboxIfWrapper(compileResult.resultType, cg)
      const elseLabel = cg.generateNewLabel()
      const endLabel = cg.generateNewLabel()
      cg.addBranchInstr(OPCODE.IFEQ, elseLabel)
      cg.code.push(OPCODE.ICONST_0)
      cg.addBranchInstr(OPCODE.GOTO, endLabel)
      elseLabel.offset = cg.code.length
      cg.code.push(OPCODE.ICONST_1)
      endLabel.offset = cg.code.length
    }
    return compileResult
  },

  PostfixExpression: (node: Node, cg: CodeGenerator) => {
    const { expression: expr } = node as PostfixExpression
    // load then increment/decrement
    const loadRes = compile(expr, cg)
    const res = codeGenerators['IncrementDecrementExpression'](node, cg)
    res.stackSize += loadRes.stackSize
    res.resultType = loadRes.resultType
    return res
  },

  ExpressionName: (node: Node, cg: CodeGenerator) => {
    const { name: name } = node as ExpressionName
    if (name.endsWith('.length')) {
      // check if getting array length
      const arrayName = name.slice(0, name.lastIndexOf('.length'))
      const info = cg.symbolTable.queryVariable(arrayName)
      if (
        (Array.isArray(info) &&
          (info[info.length - 1] as FieldInfo).typeDescriptor.includes('[')) ||
        (info as VariableInfo).typeDescriptor.includes('[')
      ) {
        compile(
          {
            kind: 'ExpressionName',
            name: arrayName
          },
          cg
        )
        cg.code.push(OPCODE.ARRAYLENGTH)
        return { stackSize: 1, resultType: cg.symbolTable.generateFieldDescriptor('int') }
      }
    }

    let info: VariableInfo | SymbolInfo[]
    try {
      info = cg.symbolTable.queryVariable(name)
    } catch (e) {
      return { stackSize: 1, resultType: 'Ljava/lang/Class;' }
    }
    if (Array.isArray(info)) {
      const fieldInfos = info
      for (let i = 0; i < fieldInfos.length; i++) {
        if (i === 0) {
          const varInfo = fieldInfos[i] as VariableInfo
          if (varInfo.index !== undefined) {
            cg.code.push(OPCODE.ALOAD, varInfo.index)
            continue
          }
        }
        const fieldInfo = fieldInfos[i] as FieldInfo
        const field = cg.constantPoolManager.indexFieldrefInfo(
          fieldInfo.parentClassName,
          fieldInfo.name,
          fieldInfo.typeDescriptor
        )
        if (i === 0 && !(fieldInfo.accessFlags & FIELD_FLAGS.ACC_STATIC)) {
          if (cg.currentMethodIsStatic) {
            throw new NonStaticReferenceInStaticContextError('field', fieldInfo.name)
          }
          // load "this"
          cg.code.push(OPCODE.ALOAD, 0)
        }
        cg.code.push(
          fieldInfo.accessFlags & FIELD_FLAGS.ACC_STATIC ? OPCODE.GETSTATIC : OPCODE.GETFIELD,
          0,
          field
        )
      }
      const fetchedFieldTypeDescriptor = (fieldInfos[fieldInfos.length - 1] as FieldInfo)
        .typeDescriptor
      return {
        stackSize: 1 + (['D', 'J'].includes(fetchedFieldTypeDescriptor) ? 1 : 0),
        resultType: fetchedFieldTypeDescriptor
      }
    } else {
      cg.code.push(
        info.typeDescriptor in normalLoadOp ? normalLoadOp[info.typeDescriptor] : OPCODE.ALOAD,
        info.index
      )
      if (info.typeDescriptor === 'D' || info.typeDescriptor === 'J') {
        return { stackSize: 2, resultType: info.typeDescriptor }
      } else {
        return { stackSize: 1, resultType: info.typeDescriptor }
      }
    }
  },

  Literal: (node: Node, cg: CodeGenerator) => {
    const { kind, value } = (node as Literal).literalType
    switch (kind) {
      case 'CharacterLiteral': {
        cg.code.push(OPCODE.BIPUSH, value.charCodeAt(0))
        return { stackSize: 1, resultType: cg.symbolTable.generateFieldDescriptor('char') }
      }
      case 'StringLiteral': {
        const strIdx = cg.constantPoolManager.indexStringInfo(value.slice(1, value.length - 1))
        cg.code.push(OPCODE.LDC, strIdx)
        return { stackSize: 1, resultType: cg.symbolTable.generateFieldDescriptor('String') }
      }
      case 'HexIntegerLiteral':
      case 'OctalIntegerLiteral':
      case 'BinaryIntegerLiteral':
      case 'DecimalIntegerLiteral': {
        const literal = parseIntegerLiteral(value)
        if (literal.isLong) {
          const idx = cg.constantPoolManager.indexLongInfo(literal.value)
          cg.code.push(OPCODE.LDC2_W, 0, idx)
          return { stackSize: 2, resultType: cg.symbolTable.generateFieldDescriptor('long') }
        }
        const n = Number(literal.value)
        if (-128 <= n && n < 128) {
          cg.code.push(OPCODE.BIPUSH, n)
        } else if (-32768 <= n && n < 32768) {
          cg.code.push(OPCODE.SIPUSH, n >> 8, n & 0xff)
        } else {
          const idx = cg.constantPoolManager.indexIntegerInfo(n)
          cg.code.push(OPCODE.LDC, idx)
        }
        return { stackSize: 1, resultType: cg.symbolTable.generateFieldDescriptor('int') }
      }
      case 'DecimalFloatingPointLiteral': {
        const d = parseFloat(value.replace(/_/g, ''))
        if (value.endsWith('f') || value.endsWith('F')) {
          const idx = cg.constantPoolManager.indexFloatInfo(d)
          cg.code.push(OPCODE.LDC, idx)
          return { stackSize: 1, resultType: cg.symbolTable.generateFieldDescriptor('float') }
        }
        const idx = cg.constantPoolManager.indexDoubleInfo(d)
        cg.code.push(OPCODE.LDC2_W, 0, idx)
        return { stackSize: 2, resultType: cg.symbolTable.generateFieldDescriptor('double') }
      }
      case 'BooleanLiteral': {
        cg.code.push(value === 'true' ? OPCODE.ICONST_1 : OPCODE.ICONST_0)
        return { stackSize: 1, resultType: cg.symbolTable.generateFieldDescriptor('boolean') }
      }
      case 'NullLiteral': {
        cg.code.push(OPCODE.ACONST_NULL)
        return { stackSize: 1, resultType: EMPTY_TYPE }
      }
    }

    return { stackSize: 1, resultType: EMPTY_TYPE }
  },

  SwitchStatement: (node: Node, cg: CodeGenerator) => {
    const { expression, cases } = node as SwitchStatement

    // Compile the switch expression
    const { stackSize: exprStackSize, resultType } = compile(expression, cg)
    let maxStack = exprStackSize

    // If the expression is an enum type, invoke ordinal() to convert to int and then continue
    let _resultType = resultType
    let enumTypeName: string | null = null
    if (_resultType && _resultType.startsWith('L') && _resultType !== 'Ljava/lang/String;') {
      const clean = classNameOf(_resultType)
      try {
        const classInfo = cg.symbolTable.queryClass(clean)
        if (classInfo.isEnum) {
          // ordinal() is inherited from java.lang.Enum; invokevirtual on the
          // enum class dispatches to it.
          cg.code.push(
            OPCODE.INVOKEVIRTUAL,
            0,
            cg.constantPoolManager.indexMethodrefInfo(clean, 'ordinal', '()I')
          )
          _resultType = 'I'
          enumTypeName = clean
          maxStack = Math.max(maxStack, exprStackSize + 1)
        }
      } catch (e) {
        // ignore: not a known class
      }
    }

    const caseLabels: Label[] = cases.map(() => cg.generateNewLabel())
    const defaultLabel = cg.generateNewLabel()
    const endLabel = cg.generateNewLabel()

    // `break` inside the switch jumps to its end label
    cg.breakLabels.push(endLabel)
    cg.breakFinallyDepths.push(cg.finallyBlockStack.length)

    if (['I', 'B', 'S', 'C'].includes(_resultType)) {
      const caseValues: number[] = []
      const caseLabelMap: Map<number, Label> = new Map()
      let hasDefault = false
      const positionOffset = cg.code.length

      cases.forEach((caseGroup, index) => {
        caseGroup.labels.forEach(label => {
          if (label.kind === 'CaseLabel') {
            const value =
              label.expression.kind === 'ExpressionName' && enumTypeName
                ? (() => {
                    const fields = cg.symbolTable.queryField(
                      `${enumTypeName}.${label.expression.name}`
                    )
                    const field = fields[fields.length - 1] as FieldInfo
                    if (field.parentClassName !== enumTypeName || field.ordinal === undefined)
                      throw new Error(`Invalid enum switch label: ${label.expression.name}`)
                    return field.ordinal
                  })()
                : label.expression.kind === 'ExpressionName'
                  ? (() => {
                      throw new Error(
                        `Identifier case labels are only supported for enum switch selectors: ${label.expression.name}`
                      )
                    })()
                  : (() => {
                      const constant = evaluateIntConstant(label.expression)
                      if (constant === undefined) throw new Error('Constant expression required')
                      return constant
                    })()
            caseValues.push(value)
            caseLabelMap.set(value, caseLabels[index])
          } else if (label.kind === 'DefaultLabel') {
            caseLabels[index] = defaultLabel
            hasDefault = true
          }
        })
      })

      const sortedCaseValues = [...new Set(caseValues)].sort((a, b) => a - b)
      const [minValue, maxValue] = [Math.min(...caseValues), Math.max(...caseValues)]
      const useTableSwitch = maxValue - minValue < caseValues.length * 2
      const caseLabelIndex: number[] = []
      let indexTracker = cg.code.length

      if (useTableSwitch) {
        cg.code.push(OPCODE.TABLESWITCH)
        indexTracker++

        // Ensure 4-byte alignment for TABLESWITCH
        while (cg.code.length % 4 !== 0) {
          cg.code.push(0) // Padding bytes (JVM requires alignment)
          indexTracker++
        }

        // Add default branch (reserve 4 bytes for default label offset)
        cg.code.push(0, 0, 0, 0)
        caseLabelIndex.push(indexTracker)
        indexTracker += 4

        // Push low and high values (min and max case values)
        cg.code.push(
          minValue >> 24,
          (minValue >> 16) & 0xff,
          (minValue >> 8) & 0xff,
          minValue & 0xff
        )
        cg.code.push(
          maxValue >> 24,
          (maxValue >> 16) & 0xff,
          (maxValue >> 8) & 0xff,
          maxValue & 0xff
        )
        indexTracker += 8

        // Generate branch table (reserve 4 bytes per entry and record start indices)
        for (let i = minValue; i <= maxValue; i++) {
          // push the 4-byte placeholder for the branch target
          cg.code.push(0, 0, 0, 0)
          caseLabelIndex.push(indexTracker)
          indexTracker += 4
        }
      } else {
        cg.code.push(OPCODE.LOOKUPSWITCH)
        indexTracker++

        // Ensure 4-byte alignment for LOOKUPSWITCH
        while (cg.code.length % 4 !== 0) {
          cg.code.push(0)
          indexTracker++
        }

        // Add default branch (reserve 4 bytes for default label offset)
        cg.code.push(0, 0, 0, 0)
        caseLabelIndex.push(indexTracker)
        indexTracker += 4

        // Push the number of case-value pairs
        cg.code.push(
          (sortedCaseValues.length >> 24) & 0xff,
          (sortedCaseValues.length >> 16) & 0xff,
          (sortedCaseValues.length >> 8) & 0xff,
          sortedCaseValues.length & 0xff
        )
        indexTracker += 4

        // Generate lookup table (pairs of case values and corresponding labels). The JVM binary
        // searches it, so the keys must be in ascending order whatever order the cases are in.
        sortedCaseValues.forEach(value => {
          // push 4-byte key
          cg.code.push(
            (value >> 24) & 0xff,
            (value >> 16) & 0xff,
            (value >> 8) & 0xff,
            value & 0xff
          )
          // reserve 4 bytes for the branch target
          cg.code.push(0, 0, 0, 0)
          // label offset starts after the 4-byte key
          caseLabelIndex.push(indexTracker + 4)
          indexTracker += 8
        })
      }

      // **Process case bodies with proper fallthrough handling**
      let previousCase: SwitchCase | null = null

      const nonDefaultCases = cases.filter(caseGroup =>
        caseGroup.labels.some(label => label.kind === 'CaseLabel')
      )

      nonDefaultCases.forEach((caseGroup, index) => {
        caseLabels[index].offset = cg.code.length

        // Ensure statements array is always defined
        caseGroup.statements = caseGroup.statements || []

        // If previous case had no statements, merge labels (fallthrough)
        if (previousCase && (previousCase.statements?.length ?? 0) === 0) {
          previousCase.labels.push(...caseGroup.labels)
        }

        // Compile case statements
        caseGroup.statements.forEach(statement => {
          const { stackSize } = compile(statement, cg)
          maxStack = Math.max(maxStack, stackSize)
        })

        previousCase = caseGroup
      })

      // **Process default case**
      defaultLabel.offset = cg.code.length
      if (hasDefault) {
        const defaultCase = cases.find(caseGroup =>
          caseGroup.labels.some(label => label.kind === 'DefaultLabel')
        )
        if (defaultCase) {
          defaultCase.statements = defaultCase.statements || []
          defaultCase.statements.forEach(statement => {
            const { stackSize } = compile(statement, cg)
            maxStack = Math.max(maxStack, stackSize)
          })
        }
      }

      // Patch switch target offsets (write full 4-byte signed offsets, big-endian)
      // Patch default target
      {
        const idx = caseLabelIndex[0]
        const defOff = defaultLabel.offset - positionOffset
        cg.code[idx] = (defOff >> 24) & 0xff
        cg.code[idx + 1] = (defOff >> 16) & 0xff
        cg.code[idx + 2] = (defOff >> 8) & 0xff
        cg.code[idx + 3] = defOff & 0xff
      }

      if (useTableSwitch) {
        const range = maxValue - minValue + 1
        for (let j = 0; j < range; j++) {
          const idx = caseLabelIndex[1 + j]
          const lbl = caseLabelMap.get(minValue + j) || defaultLabel
          const off = lbl.offset - positionOffset
          cg.code[idx] = (off >> 24) & 0xff
          cg.code[idx + 1] = (off >> 16) & 0xff
          cg.code[idx + 2] = (off >> 8) & 0xff
          cg.code[idx + 3] = off & 0xff
        }
      } else {
        for (let k = 0; k < sortedCaseValues.length; k++) {
          const idx = caseLabelIndex[1 + k]
          const lbl = caseLabelMap.get(sortedCaseValues[k]) || defaultLabel
          const off = lbl.offset - positionOffset
          cg.code[idx] = (off >> 24) & 0xff
          cg.code[idx + 1] = (off >> 16) & 0xff
          cg.code[idx + 2] = (off >> 8) & 0xff
          cg.code[idx + 3] = off & 0xff
        }
      }

      endLabel.offset = cg.code.length
    } else if (_resultType === 'Ljava/lang/String;') {
      // **String Switch Handling**
      const hashCaseMap: Map<number, Label> = new Map()

      // Compute and store hashCode()
      cg.code.push(
        OPCODE.INVOKEVIRTUAL,
        0,
        cg.constantPoolManager.indexMethodrefInfo('java/lang/String', 'hashCode', '()I')
      )

      // Create lookup table for hashCodes
      cases.forEach((caseGroup, index) => {
        caseGroup.labels.forEach(label => {
          if (label.kind === 'CaseLabel') {
            const caseValue = (label.expression as Literal).literalType.value
            const hashCodeValue = hashCode(caseValue.slice(1, caseValue.length - 1))
            if (!hashCaseMap.has(hashCodeValue)) {
              hashCaseMap.set(hashCodeValue, caseLabels[index])
            }
          } else if (label.kind === 'DefaultLabel') {
            caseLabels[index] = defaultLabel
          }
        })
      })

      const caseLabelIndex: number[] = []
      let indexTracker = cg.code.length
      const positionOffset = cg.code.length

      // **LOOKUPSWITCH Implementation**
      cg.code.push(OPCODE.LOOKUPSWITCH)
      indexTracker++

      // Ensure 4-byte alignment
      while (cg.code.length % 4 !== 0) {
        cg.code.push(0)
        indexTracker++
      }

      // Default jump target (reserve 4 bytes)
      cg.code.push(0, 0, 0, 0)
      caseLabelIndex.push(indexTracker)
      indexTracker += 4

      // The JVM binary searches the table, so the hash codes must be in ascending (signed) order
      const sortedHashEntries = [...hashCaseMap.entries()].sort((a, b) => a[0] - b[0])

      // Number of case-value pairs
      cg.code.push(
        (hashCaseMap.size >> 24) & 0xff,
        (hashCaseMap.size >> 16) & 0xff,
        (hashCaseMap.size >> 8) & 0xff,
        hashCaseMap.size & 0xff
      )
      indexTracker += 4

      // Populate LOOKUPSWITCH
      const hashLabels: Label[] = []
      sortedHashEntries.forEach(([hashCode, label]) => {
        cg.code.push(
          (hashCode >> 24) & 0xff,
          (hashCode >> 16) & 0xff,
          (hashCode >> 8) & 0xff,
          hashCode & 0xff
        )
        // reserve 4 bytes for the branch target
        cg.code.push(0, 0, 0, 0)
        // label offset starts after the 4-byte key
        caseLabelIndex.push(indexTracker + 4)
        hashLabels.push(label)
        indexTracker += 8
      })

      // **Case Handling**
      let previousCase: SwitchCase | null = null

      cases
        .filter(caseGroup => caseGroup.labels.some(label => label.kind === 'CaseLabel'))
        .forEach((caseGroup, index) => {
          caseLabels[index].offset = cg.code.length

          // Ensure statements exist
          caseGroup.statements = caseGroup.statements || []

          // Handle fallthrough
          if (previousCase && (previousCase.statements?.length ?? 0) === 0) {
            previousCase.labels.push(...caseGroup.labels)
          }

          // **String Comparison for Collisions**
          const caseValue = caseGroup.labels.find(
            (label): label is CaseLabel => label.kind === 'CaseLabel'
          )
          if (caseValue) {
            // TODO(#162): check for actual String equality instead of just rely on hashCode equality
            //  (see the commented out code below)

            // const caseStr = (caseValue.expression as Literal).literalType.value;
            // const caseStrIndex = cg.constantPoolManager.indexStringInfo(caseStr);

            // cg.code.push(OPCODE.LDC, caseStrIndex);
            // cg.code.push(
            //   OPCODE.INVOKEVIRTUAL,
            //   0,
            //   cg.constantPoolManager.indexMethodrefInfo("java/lang/String", "equals", "(Ljava/lang/Object;)Z")
            // );
            //
            const caseEndLabel = cg.generateNewLabel()
            // cg.addBranchInstr(OPCODE.IFEQ, caseEndLabel);

            // Compile case statements
            caseGroup.statements.forEach(statement => {
              const { stackSize } = compile(statement, cg)
              maxStack = Math.max(maxStack, stackSize)
            })

            caseEndLabel.offset = cg.code.length
          }

          previousCase = caseGroup
        })

      // **Default Case Handling**
      defaultLabel.offset = cg.code.length
      const defaultCase = cases.find(caseGroup =>
        caseGroup.labels.some(label => label.kind === 'DefaultLabel')
      )

      if (defaultCase) {
        defaultCase.statements = defaultCase.statements || []
        defaultCase.statements.forEach(statement => {
          const { stackSize } = compile(statement, cg)
          maxStack = Math.max(maxStack, stackSize)
        })
      }

      // Patch default target
      {
        const idx = caseLabelIndex[0]
        const defOff = defaultLabel.offset - positionOffset
        cg.code[idx] = (defOff >> 24) & 0xff
        cg.code[idx + 1] = (defOff >> 16) & 0xff
        cg.code[idx + 2] = (defOff >> 8) & 0xff
        cg.code[idx + 3] = defOff & 0xff
      }

      // Patch hash-case entries (in the sorted order they were written)
      for (let k = 0; k < hashLabels.length; k++) {
        const idx = caseLabelIndex[1 + k]
        const off = hashLabels[k].offset - positionOffset
        cg.code[idx] = (off >> 24) & 0xff
        cg.code[idx + 1] = (off >> 16) & 0xff
        cg.code[idx + 2] = (off >> 8) & 0xff
        cg.code[idx + 3] = off & 0xff
      }

      endLabel.offset = cg.code.length
    } else {
      throw new Error(
        `Switch statements only support byte, short, int, char, String, or enum types. Found: ${_resultType}`
      )
    }

    cg.breakLabels.pop()
    cg.breakFinallyDepths.pop()

    return { stackSize: maxStack, resultType: EMPTY_TYPE }
  }
}

class CodeGenerator {
  symbolTable: SymbolTable
  constantPoolManager: ConstantPoolManager
  maxLocals: number = 0
  stackSize: number = 0
  exceptionTable: Array<ExceptionHandler> = []
  labels: Label[] = []
  loopLabels: Label[][] = []
  // end label of every enclosing loop and switch (innermost last), the targets of `break`
  breakLabels: Label[] = []
  // for each loop and switch, how many finally blocks enclose it (they are not left by a jump)
  loopFinallyDepths: number[] = []
  breakFinallyDepths: number[] = []
  // The try statements that the code being compiled is inside of, innermost last. Each has the
  // ranges of code that its handlers must not cover: the copies of finally blocks that a
  // `return`, `break` or `continue` runs after leaving it
  tryStack: Array<{ gaps: Array<[number, number]> }> = []
  // for each pending finally block, the position in `tryStack` of the try statement it belongs to
  finallyTryPositions: number[] = []
  finallyBlockStack: Node[] = []
  code: number[] = []
  currentClass: string
  currentMethodIsStatic: boolean = false
  currentMethodReturnType: string = ''
  // The checked exceptions (JLS 11.1.1) that the code compiled so far can throw, as binary class
  // names: one set for each enclosing try block, and the method's own at the bottom
  thrownCheckedExceptions: Array<Set<string>> = [new Set()]
  // The binary names of the exception classes in the `throws` clause of the method
  declaredExceptions: string[] = []
  // For each `catch (E e)` being compiled, the checked exceptions that `throw e` can throw
  // (JLS 11.2.2), by the name of the catch parameter
  preciseRethrows: Map<string, string[]> = new Map()

  constructor(symbolTable: SymbolTable, constantPoolManager: ConstantPoolManager) {
    this.symbolTable = symbolTable
    this.constantPoolManager = constantPoolManager
  }

  /** Notes that the code being compiled can throw these exceptions (the unchecked ones don't count). */
  recordThrown(exceptions: string[] | undefined) {
    const thrown = this.thrownCheckedExceptions[this.thrownCheckedExceptions.length - 1]
    for (const exception of exceptions ?? []) {
      if (this.symbolTable.isCheckedException(exception) === true) thrown.add(exception)
    }
  }

  generateNewLabel(): Label {
    const label = {
      offset: 0,
      pointedBy: []
    }
    this.labels.push(label)
    return label
  }

  addBranchInstr(opcode: OPCODE, label: Label) {
    label.pointedBy.push(this.code.length)
    this.code.push(opcode, 0, 0)
  }

  resolveLabels() {
    for (const label of this.labels) {
      label.pointedBy.forEach(idx => {
        const offset = label.offset - idx
        this.code[idx + 1] = offset >> 8
        this.code[idx + 2] = offset & 0xff
      })
    }
  }

  generateCode(currentClass: string, methodNode: MethodDeclaration) {
    this.symbolTable.extend()
    this.currentClass = currentClass
    this.currentMethodIsStatic = methodNode.methodModifier.includes('static')
    this.currentMethodReturnType = ''
    const returnType = methodNode.methodHeader.result
    if (returnType && returnType !== 'void') {
      try {
        this.currentMethodReturnType = this.symbolTable.generateFieldDescriptor(returnType)
      } catch (e) {
        // leave unknown return types unconverted
      }
    }
    this.exceptionTable = []
    this.declaredExceptions = (methodNode.methodHeader.throws ?? []).map(name => {
      try {
        return this.symbolTable.queryClass(name).name
      } catch (e) {
        return name
      }
    })
    if (!this.currentMethodIsStatic) {
      this.maxLocals++
    }

    methodNode.methodHeader.formalParameterList.forEach(p => {
      const paramInfo = {
        name: p.identifier,
        accessFlags: 0,
        index: this.maxLocals,
        typeName: p.unannType,
        typeDescriptor: this.symbolTable.generateFieldDescriptor(p.unannType)
      }
      this.symbolTable.insertVariableInfo(paramInfo)
      if (['D', 'J'].includes(paramInfo.typeDescriptor)) {
        this.maxLocals += 2
      } else {
        this.maxLocals++
      }
    })

    if (methodNode.methodHeader.identifier === '<init>') {
      this.stackSize = Math.max(this.stackSize, 1)
      const parentClass =
        this.symbolTable.queryClass(currentClass).parentClassName || 'java/lang/Object'
      this.code.push(
        OPCODE.ALOAD_0,
        OPCODE.INVOKESPECIAL,
        0,
        this.constantPoolManager.indexMethodrefInfo(parentClass, '<init>', '()V')
      )
      // the implicit super() throws what the superclass's constructor throws (JLS 11.2.2)
      try {
        const superConstructor = (this.symbolTable.queryMethod('<init>') as MethodInfos).find(
          m => m.className === parentClass && m.typeDescriptor === '()V'
        )
        this.recordThrown(superConstructor?.exceptions)
      } catch (e) {
        // a superclass without constructors in the symbol table throws nothing we know of
      }
    }

    this.stackSize = Math.max(this.stackSize, compile(methodNode.methodBody, this).stackSize)

    // JLS 11.2: a checked exception that the body can throw must be declared by the method
    for (const thrown of this.thrownCheckedExceptions[0]) {
      const isDeclared = this.declaredExceptions.some(
        declared => this.symbolTable.classReaches(thrown, declared) === true
      )
      if (!isDeclared) throw new UnreportedExceptionError(exceptionDisplayName(thrown))
    }
    if (methodNode.methodHeader.result === 'void') {
      this.code.push(OPCODE.RETURN)
    }
    this.resolveLabels()

    const attributes: Array<AttributeInfo> = []
    const codeBuf = new Uint8Array(this.code).buffer
    const dataView = new DataView(codeBuf)
    this.code.forEach((x, i) => dataView.setUint8(i, x))

    const attributeLength =
      12 +
      this.code.length +
      8 * this.exceptionTable.length +
      attributes.map(attr => attr.attributeLength + 6).reduce((acc, val) => acc + val, 0)
    this.symbolTable.teardown()

    return {
      attributeNameIndex: this.constantPoolManager.indexUtf8Info('Code'),
      attributeLength: attributeLength,
      maxStack: this.stackSize,
      maxLocals: this.maxLocals,
      codeLength: this.code.length,
      code: dataView,
      exceptionTableLength: this.exceptionTable.length,
      exceptionTable: this.exceptionTable,
      attributesCount: attributes.length,
      attributes: attributes
    }
  }
}

export function generateCode(
  symbolTable: SymbolTable,
  constantPoolManager: ConstantPoolManager,
  currentClass: string,
  methodNode: MethodDeclaration
) {
  const codeGenerator = new CodeGenerator(symbolTable, constantPoolManager)
  return codeGenerator.generateCode(currentClass, methodNode)
}
