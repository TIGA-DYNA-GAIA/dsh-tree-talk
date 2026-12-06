/** 让模型提笔记元信息：提示词拼装、回答解析、分类对齐。 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { buildSuggestPrompt, matchCategory, parseSuggest } from '../lib/suggest.js'

const candidates = [
  '日常学习有感/杂乱但是很有趣的知识？/电源设计',
  '日常学习有感/杂乱但是很有趣的知识？/EDA-PCB',
]

const nodes = [
  { title: '反激变压器怎么绕', summary: '先算匝比再绕' },
  { title: '空载为什么啸叫', summary: '轻载进入跳周期' },
]

test('提示词带上候选分类与思考内容', () => {
  const prompt = buildSuggestPrompt({ nodes, candidates })
  assert.match(prompt, /只输出一行 JSON/)
  assert.match(prompt, /候选分类/)
  assert.match(prompt, /电源设计/)
  assert.match(prompt, /反激变压器怎么绕/)
})

test('解析：模型给一行 JSON 就能用', () => {
  const parsed = parseSuggest('{"title":"反激调试","category":"电源设计","tags":["电源","调试"],"summary":"绕变压器与啸叫"}', candidates)
  assert.equal(parsed.title, '反激调试')
  assert.equal(parsed.category, candidates[0], '短分类名要对齐回完整路径')
  assert.deepEqual(parsed.tags, ['电源', '调试'])
})

test('解析：带代码块和前言也能挑出 JSON', () => {
  const parsed = parseSuggest('好的，这是建议：\n```json\n{"title":"空载啸叫","category":"电源设计"}\n```\n完成', candidates)
  assert.equal(parsed.title, '空载啸叫')
})

test('解析：不是 JSON 就返回 null，让调用方回退', () => {
  assert.equal(parseSuggest('我不太确定', candidates), null)
  assert.equal(parseSuggest('', candidates), null)
  assert.equal(parseSuggest('{"foo": 1}', candidates), null, '没有任何可用字段也算失败')
})

test('分类：造出来的名字不会被接受', () => {
  assert.equal(matchCategory('电磁兼容', candidates), '')
  assert.equal(matchCategory('eda-pcb', candidates), candidates[1], '大小写与短名都要认')
  assert.equal(matchCategory('', candidates), '')
})

test('候选里没有的分类：当作「新分类」提议，而不是丢掉', () => {
  const parsed = parseSuggest('{"title":"插件开发","category":"软件与工具","tags":["开发"]}', candidates)
  assert.equal(parsed.category, '软件与工具')
  assert.equal(parsed.categoryIsNew, true, '界面要能标出「写进库才会建目录」')
})

test('命中候选时不算新分类', () => {
  const parsed = parseSuggest('{"title":"反激","category":"电源设计"}', candidates)
  assert.equal(parsed.category, candidates[0])
  assert.equal(parsed.categoryIsNew, false)
})

test('标签最多留 4 个，空的丢掉', () => {
  const parsed = parseSuggest('{"title":"x","tags":["a","","b","c","d","e"]}', candidates)
  assert.deepEqual(parsed.tags, ['a', 'b', 'c', 'd'])
})
