// Test script for PNG character card generation
// Run with: node --experimental-strip-types test-png-generation.ts

import { generateCharacterCard, readCharacterFromPNG, characterToCard } from './generators/character-card';
import type { Character } from './database/characters';

const testCharacter: Character = {
  id: 1,
  name: '测试角色',
  description: '这是一个测试角色描述',
  personality: '友好且乐于助人',
  scenario: '在咖啡馆相遇',
  first_mes: '你好，很高兴认识你！',
  mes_example: '示例消息内容',
  creator_notes: '创建者备注',
  system_prompt: '系统提示',
  post_history_instructions: '后续指令',
  alternate_greetings: ['你好', '嗨'],
  tags: ['测试', '角色'],
  creator: '测试创建者',
  character_version: '1.0',
  extensions: {},
  created_at: Date.now(),
  updated_at: Date.now()
};

console.log('Testing PNG character card generation...\n');

// Test 1: Generate PNG
console.log('Test 1: Generate character card PNG');
const pngBuffer = generateCharacterCard(testCharacter);
console.log(`  PNG buffer length: ${pngBuffer.length} bytes`);
console.log(`  First 8 bytes (PNG signature): ${Array.from(pngBuffer.slice(0, 8)).join(', ')}`);

// Verify PNG signature
const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const hasValidSignature = PNG_SIGNATURE.every((b, i) => pngBuffer[i] === b);
console.log(`  Valid PNG signature: ${hasValidSignature ? 'YES' : 'NO'}`);

// Test 2: Read back character data
console.log('\nTest 2: Read character data from PNG');
const readCard = readCharacterFromPNG(pngBuffer.buffer as ArrayBuffer);
if (readCard) {
  console.log(`  Spec: ${readCard.spec}`);
  console.log(`  Spec version: ${readCard.spec_version}`);
  console.log(`  Character name: ${readCard.data.name}`);
  console.log(`  Description length: ${readCard.data.description.length} chars`);
  console.log('  Successfully read character from PNG!');
} else {
  console.log('  FAILED to read character from PNG');
}

// Test 3: Verify round-trip
console.log('\nTest 3: Round-trip verification');
const originalCard = characterToCard(testCharacter);
if (readCard && JSON.stringify(originalCard) === JSON.stringify(readCard)) {
  console.log('  Round-trip successful! Data matches.');
} else {
  console.log('  Round-trip FAILED! Data mismatch.');
}

console.log('\nAll tests completed!');