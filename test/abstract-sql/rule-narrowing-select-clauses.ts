import * as AbstractSQLCompiler from '../../out/abstract-sql-compiler.js';
import { expect } from 'chai';

const ruleSE = 'It is necessary that each pilot has an age that is at most 1';
const compileRule = (ruleBody: AbstractSQLCompiler.AbstractSqlQuery) =>
	AbstractSQLCompiler.postgres.compileSchema({
		synonyms: {},
		relationships: {},
		tables: {
			pilot: {
				name: 'pilot',
				resourceName: 'pilot',
				idField: 'id',
				fields: [
					{
						fieldName: 'id',
						dataType: 'Serial',
						required: true,
						index: 'PRIMARY KEY',
					},
					{ fieldName: 'age', dataType: 'Integer', required: true },
				],
				indexes: [],
				primitive: false,
			},
		},
		rules: [['Rule', ['Body', ruleBody], ['StructuredEnglish', ruleSE]]],
		lfInfo: {
			rules: { [ruleSE]: { root: { table: 'pilot', alias: 'pilot.0' } } },
		},
	}).rules[0];

const selectPilots = (
	select: AbstractSQLCompiler.SelectNode,
	clause: AbstractSQLCompiler.SelectQueryStatementNode,
): AbstractSQLCompiler.SelectQueryNode => [
	'SelectQuery',
	select,
	['From', ['Alias', ['Table', 'pilot'], 'pilot.0']],
	[
		'Where',
		['GreaterThan', ['ReferencedField', 'pilot.0', 'age'], ['Number', 1]],
	],
	clause,
];

const clauses = {
	'GROUP BY': ['GroupBy', [['ReferencedField', 'pilot.0', 'age']]],
	HAVING: ['Having', ['GreaterThan', ['Count', '*'], ['Number', 1]]],
	LIMIT: ['Limit', ['Number', 1]],
	OFFSET: ['Offset', ['Number', 1]],
} satisfies Record<string, AbstractSQLCompiler.SelectQueryStatementNode>;

describe('rule narrowing select clauses', () => {
	// eg `(SELECT COUNT(*) ... HAVING COUNT(*) > 1) = 0` is NULL (so it passes) for up to 1 row and false for more,
	// so narrowing it to the affected rows would miss violations that also involve unaffected rows
	for (const [name, clause] of Object.entries(clauses)) {
		it(`should not narrow (SELECT COUNT(*) ... ${name}) = 0 rules`, () => {
			const rule = compileRule([
				'Equals',
				selectPilots(['Select', [['Count', '*']]], clause),
				['Number', 0],
			]);
			expect(rule.bindings).to.deep.equal([]);
			expect(rule.sql).to.not.include('ANY(');
		});
	}

	// eg `NOT EXISTS (SELECT ... OFFSET 1)` means "at most 1 row"
	for (const name of ['HAVING', 'OFFSET'] as const) {
		it(`should not narrow NOT EXISTS (SELECT ... ${name}) rules`, () => {
			const rule = compileRule([
				'NotExists',
				selectPilots(['Select', []], clauses[name]),
			]);
			expect(rule.bindings).to.deep.equal([]);
			expect(rule.sql).to.not.include('ANY(');
		});
	}

	// These don't change whether the subquery returns any rows
	for (const name of ['GROUP BY', 'LIMIT'] as const) {
		it(`should still narrow NOT EXISTS (SELECT ... ${name}) rules`, () => {
			const rule = compileRule([
				'NotExists',
				selectPilots(['Select', []], clauses[name]),
			]);
			expect(rule.bindings).to.deep.equal([['Bind', 'pilot']]);
			expect(rule.sql).to.include('ANY(');
		});
	}
});
