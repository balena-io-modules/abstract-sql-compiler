import { expect } from 'chai';
import * as AbstractSqlCompiler from '../../out/abstract-sql-compiler.js';

describe('getRuleReferencedFields with tables that have no referenced fields', () => {
	it('should track inserts for a table in a NOT EXISTS', () => {
		expect(
			AbstractSqlCompiler.postgres.getRuleReferencedFields([
				'NotExists',
				['SelectQuery', ['Select', []], ['From', ['Table', 'a']]],
			]),
		).to.deep.equal({
			a: { create: [''], update: [], delete: [] },
		});
	});

	it('should track inserts for a table in a COUNT(*) = 0', () => {
		expect(
			AbstractSqlCompiler.postgres.getRuleReferencedFields([
				'Equals',
				[
					'SelectQuery',
					['Select', [['Count', '*']]],
					['From', ['Alias', ['Table', 'a'], 'a']],
				],
				['Number', 0],
			]),
		).to.deep.equal({
			a: { create: [''], update: [], delete: [] },
		});
	});

	it('should track deletes for a table in an EXISTS', () => {
		expect(
			AbstractSqlCompiler.postgres.getRuleReferencedFields([
				'Exists',
				['SelectQuery', ['Select', []], ['From', ['Table', 'a']]],
			]),
		).to.deep.equal({
			a: { create: [], update: [], delete: [''] },
		});
	});

	it('should track inserts for a table in a multi table NOT EXISTS', () => {
		expect(
			AbstractSqlCompiler.postgres.getRuleReferencedFields([
				'NotExists',
				[
					'SelectQuery',
					['Select', []],
					['From', ['Alias', ['Table', 'a'], 'a']],
					['From', ['Alias', ['Table', 'b'], 'b']],
					['Where', ['Equals', ['ReferencedField', 'b', 'x'], ['Number', 1]]],
				],
			]),
		).to.deep.equal({
			a: { create: [''], update: [], delete: [] },
			b: { create: ['x'], update: ['x'], delete: [] },
		});
	});

	it('should track each unreferenced use of a table with its own safety', () => {
		expect(
			AbstractSqlCompiler.postgres.getRuleReferencedFields([
				'NotExists',
				[
					'SelectQuery',
					['Select', []],
					['From', ['Alias', ['Table', 'a'], 'a.0']],
					[
						'Where',
						[
							'NotExists',
							[
								'SelectQuery',
								['Select', []],
								['From', ['Alias', ['Table', 'a'], 'a.1']],
								['From', ['Alias', ['Table', 'b'], 'b.2']],
								[
									'Where',
									[
										'Equals',
										['ReferencedField', 'b.2', 'x'],
										['ReferencedField', 'a.0', 'x'],
									],
								],
							],
						],
					],
				],
			]),
		).to.deep.equal({
			a: { create: ['x'], update: ['x'], delete: [''] },
			b: { create: [], update: ['x'], delete: ['x'] },
		});
	});
});
