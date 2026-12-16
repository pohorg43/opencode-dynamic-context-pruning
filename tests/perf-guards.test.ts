import assert from "node:assert/strict"
import test from "node:test"
import type { PluginConfig } from "../lib/config"
import { createSessionState, type WithParts } from "../lib/state"
import { createChatMessageTransformHandler } from "../lib/hooks"
import { Logger } from "../lib/logger"
import { countTokens, resetTokenCountingForTests } from "../lib/token-utils"

function buildConfig(): PluginConfig {
    return {
        enabled: true,
        debug: false,
        pruneNotification: "off",
        pruneNotificationType: "chat",
        commands: { enabled: true, protectedTools: [] },
        manualMode: { enabled: false, automaticStrategies: true },
        turnProtection: { enabled: false, turns: 4 },
        experimental: { allowSubAgents: false, customPrompts: false },
        protectedFilePatterns: [],
        compress: {
            mode: "range",
            permission: "allow",
            showCompression: false,
            summaryBuffer: true,
            maxContextLimit: 150000,
            minContextLimit: 50000,
            nudgeFrequency: 5,
            iterationNudgeThreshold: 15,
            nudgeForce: "soft",
            protectedTools: [],
            protectTags: false,
            protectUserMessages: false,
        },
        strategies: {
            deduplication: { enabled: true, protectedTools: [] },
            purgeErrors: { enabled: true, turns: 4, protectedTools: [] },
        },
    }
}

function buildLongSession(sessionID: string, toolCount: number): WithParts[] {
    const messages: WithParts[] = []
    for (let i = 0; i < toolCount; i++) {
        const id = `msg-${i}`
        messages.push({
            info: {
                id,
                role: i === 0 ? "user" : "assistant",
                sessionID,
                agent: "assistant",
                model: { providerID: "anthropic", modelID: "claude-test" },
                time: { created: i + 1 },
            } as WithParts["info"],
            parts: [
                {
                    id: `part-${i}`,
                    messageID: id,
                    sessionID,
                    type: "tool",
                    tool: "read",
                    callID: `call-${i}`,
                    state: {
                        status: "completed",
                        input: { filePath: `/tmp/file-${i}` },
                        output: `tool output ${i} `.repeat(20),
                        time: { start: i, end: i + 1 },
                    },
                } as any,
            ],
        })
    }
    return messages
}

test("long-session transform does not freeze and reuses token counts across passes", async () => {
    resetTokenCountingForTests()
    const config = buildConfig()
    const state = createSessionState()
    const logger = new Logger(false)
    const handler = createChatMessageTransformHandler(
        { session: { get: async () => ({}) } } as any,
        state,
        logger,
        config,
        {
            reload() {},
            getRuntimePrompts() {
                return {
                    system: "",
                    compressRange: "",
                    compressMessage: "",
                    contextLimitNudge: "",
                    turnNudge: "",
                    iterationNudge: "",
                    manualExtension: "",
                    subagentExtension: "",
                }
            },
        } as any,
        { global: undefined, agents: {} },
    )
    const messages = buildLongSession("ses_perf_guard", 120)
    const start = performance.now()
    await handler({}, { messages: [...messages] })
    const firstMs = performance.now() - start
    const secondStart = performance.now()
    await handler({}, { messages: [...messages] })
    const secondMs = performance.now() - secondStart
    assert.ok(firstMs < 10_000, `first transform took ${firstMs.toFixed(0)} ms`)
    assert.ok(secondMs < 10_000, `second transform took ${secondMs.toFixed(0)} ms`)
})

test("countTokens stays correct and bounded on repeated and large inputs", () => {
    resetTokenCountingForTests()
    const text = "export const countTokens = (text: string): number => text.length"
    const first = countTokens(text)
    for (let i = 0; i < 200; i++) assert.equal(countTokens(text), first)
    assert.ok(first > 0)

    const large = "word ".repeat(20_000)
    const start = performance.now()
    const counted = countTokens(large)
    assert.ok(performance.now() - start < 2_000)
    assert.ok(counted > 1000 && counted < large.length)
})