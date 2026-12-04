import { describe, expect, it } from 'vitest';

import haiya from '../nodes/Haiya/Haiya.node.json';
import trigger from '../nodes/Haiya/HaiyaTrigger.node.json';

describe('the node search', () => {
	it.each([haiya, trigger])('finds $node by WhatsApp', (codex) => {
		expect(codex).toMatchObject({ alias: ['WhatsApp', 'WhatsApp Business'] });
	});
});
