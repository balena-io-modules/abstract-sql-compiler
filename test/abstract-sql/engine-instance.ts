import * as AbstractSQLCompiler from '../../out/abstract-sql-compiler.js';
import { expect } from 'chai';

describe('engine instances', () => {
	for (const engineName of ['postgres', 'mysql', 'websql'] as const) {
		it(`should provide the full EngineInstance interface for ${engineName}`, () => {
			// This is also a compile time check that the exports satisfy the interface
			const engine: AbstractSQLCompiler.EngineInstance =
				AbstractSQLCompiler[engineName];
			expect(engine.optimizeSchema).to.be.a('function');
			expect(engine.generateRuleSlug('test', ['Boolean', true])).to.match(
				/^test\$/,
			);
		});
	}
});

describe('getModifiedFields', () => {
	const from: AbstractSQLCompiler.FromNode = ['From', ['Table', 'test']];
	it('should return the modified fields of an update', () => {
		expect(
			AbstractSQLCompiler.postgres.getModifiedFields([
				'UpdateQuery',
				from,
				['Fields', ['a', 'b']],
				[
					'Values',
					[
						['Bind', 0],
						['Bind', 1],
					],
				],
			]),
		).to.deep.equal({ table: 'test', action: 'update', fields: ['a', 'b'] });
	});
	it('should return the table of an insert/delete', () => {
		expect(
			AbstractSQLCompiler.postgres.getModifiedFields([
				'InsertQuery',
				from,
				['Fields', ['a']],
				['Values', [['Bind', 0]]],
			]),
		).to.deep.equal({ table: 'test', action: 'create' });
		expect(
			AbstractSQLCompiler.postgres.getModifiedFields(['DeleteQuery', from]),
		).to.deep.equal({ table: 'test', action: 'delete' });
	});
	it('should return the modified fields of both parts of an upsert', () => {
		expect(
			AbstractSQLCompiler.postgres.getModifiedFields([
				'UpsertQuery',
				['InsertQuery', from, ['Fields', ['a']], ['Values', [['Bind', 0]]]],
				['UpdateQuery', from, ['Fields', ['a']], ['Values', [['Bind', 0]]]],
			]),
		).to.deep.equal([
			{ table: 'test', action: 'create' },
			{ table: 'test', action: 'update', fields: ['a'] },
		]);
	});
	it('should return undefined for a select', () => {
		expect(
			AbstractSQLCompiler.postgres.getModifiedFields([
				'SelectQuery',
				['Select', []],
				from,
			]),
		).to.equal(undefined);
	});
});
