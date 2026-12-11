import { expect } from 'chai';
import * as AbstractSqlCompiler from '../../out/abstract-sql-compiler.js';

const onAIdEqualsBA: AbstractSqlCompiler.OnNode = [
	'On',
	['Equals', ['ReferencedField', 'a', 'id'], ['ReferencedField', 'b', 'a']],
];

const ruleWithJoin = (
	join: AbstractSqlCompiler.JoinTypeNodes,
	where: AbstractSqlCompiler.BooleanTypeNodes = [
		'Equals',
		['ReferencedField', 'b', 'x'],
		['Number', 1],
	],
): AbstractSqlCompiler.AbstractSqlQuery => [
	'NotExists',
	[
		'SelectQuery',
		['Select', []],
		['From', ['Alias', ['Table', 'a'], 'a']],
		join,
		['Where', where],
	],
];

const innerJoinResult = {
	a: { create: ['id'], update: ['id'], delete: [] },
	b: { create: ['a', 'x'], update: ['a', 'x'], delete: [] },
};
const outerJoinResult = {
	a: { create: ['id'], update: ['id'], delete: ['id'] },
	b: { create: ['a', 'x'], update: ['a', 'x'], delete: ['a', 'x'] },
};

describe('getRuleReferencedFields with joins', () => {
	it('should treat inner joined tables like other tables in the from', () => {
		expect(
			AbstractSqlCompiler.postgres.getRuleReferencedFields(
				ruleWithJoin(['Join', ['Alias', ['Table', 'b'], 'b'], onAIdEqualsBA]),
			),
		).to.deep.equal(innerJoinResult);
	});

	it('should treat unaliased inner joined tables like other tables in the from', () => {
		expect(
			AbstractSqlCompiler.postgres.getRuleReferencedFields(
				ruleWithJoin(['Join', ['Table', 'b'], onAIdEqualsBA]),
			),
		).to.deep.equal(innerJoinResult);
	});

	it('should treat cross joined tables like other tables in the from', () => {
		expect(
			AbstractSqlCompiler.postgres.getRuleReferencedFields(
				ruleWithJoin(
					['CrossJoin', ['Alias', ['Table', 'b'], 'b']],
					[
						'And',
						[
							'Equals',
							['ReferencedField', 'a', 'id'],
							['ReferencedField', 'b', 'a'],
						],
						['Equals', ['ReferencedField', 'b', 'x'], ['Number', 1]],
					],
				),
			),
		).to.deep.equal(innerJoinResult);
	});

	it('should track inserts into cross joined tables without referenced fields', () => {
		expect(
			AbstractSqlCompiler.postgres.getRuleReferencedFields(
				ruleWithJoin(
					['CrossJoin', ['Alias', ['Table', 'b'], 'b']],
					['Equals', ['ReferencedField', 'a', 'x'], ['Number', 1]],
				),
			),
		).to.deep.equal({
			a: { create: ['x'], update: ['x'], delete: [] },
			b: { create: [''], update: [], delete: [] },
		});
	});

	it('should track inserts into tables without referenced fields when there is an outer join', () => {
		expect(
			AbstractSqlCompiler.postgres.getRuleReferencedFields(
				ruleWithJoin(
					[
						'LeftJoin',
						['Alias', ['Table', 'b'], 'b'],
						['On', ['Equals', ['ReferencedField', 'b', 'x'], ['Number', 1]]],
					],
					['IsNotDistinctFrom', ['ReferencedField', 'b', 'id'], ['Null']],
				),
			),
		).to.deep.equal({
			a: { create: [''], update: [], delete: [''] },
			b: { create: ['x', 'id'], update: ['x', 'id'], delete: ['x', 'id'] },
		});
	});

	it('should track fields selected via `*` in a joined derived table', () => {
		expect(
			AbstractSqlCompiler.postgres.getRuleReferencedFields([
				'NotExists',
				[
					'SelectQuery',
					['Select', []],
					['From', ['Alias', ['Table', 'a'], 'a']],
					[
						'Join',
						[
							'Alias',
							[
								'SelectQuery',
								['Select', [['Field', '*']]],
								['From', ['Table', 'b']],
							],
							'sq',
						],
						[
							'On',
							[
								'Equals',
								['ReferencedField', 'sq', 'id'],
								['ReferencedField', 'a', 'id'],
							],
						],
					],
					['Where', ['Equals', ['ReferencedField', 'sq', 'x'], ['Number', 1]]],
				],
			]),
		).to.deep.equal({
			a: { create: ['id'], update: ['id'], delete: [] },
			b: {
				create: ['', 'id', 'x'],
				update: ['id', 'x'],
				delete: ['', 'id', 'x'],
			},
		});
	});

	it('should track every operation of joined tables that feed a HAVING aggregate', () => {
		// Each matching row of `b` adds another copy of `a.y` to the sum, so deleting rows of `b` can make it drop below 3
		expect(
			AbstractSqlCompiler.postgres.getRuleReferencedFields([
				'NotExists',
				[
					'SelectQuery',
					['Select', []],
					['From', ['Alias', ['Table', 'a'], 'a']],
					[
						'Join',
						['Alias', ['Table', 'b'], 'b'],
						[
							'On',
							[
								'Equals',
								['ReferencedField', 'b', 'x'],
								['ReferencedField', 'a', 'id'],
							],
						],
					],
					['GroupBy', [['ReferencedField', 'a', 'id']]],
					[
						'Having',
						['LessThan', ['Sum', ['ReferencedField', 'a', 'y']], ['Number', 3]],
					],
				],
			]),
		).to.deep.equal({
			a: { create: ['id', 'y'], update: ['id', 'y'], delete: ['id', 'y'] },
			b: { create: ['x'], update: ['x'], delete: ['x'] },
		});
	});

	for (const joinType of ['LeftJoin', 'RightJoin', 'FullJoin'] as const) {
		it(`should treat ${joinType} tables as able to affect the rule for any operation`, () => {
			expect(
				AbstractSqlCompiler.postgres.getRuleReferencedFields(
					ruleWithJoin([
						joinType,
						['Alias', ['Table', 'b'], 'b'],
						onAIdEqualsBA,
					]),
				),
			).to.deep.equal(outerJoinResult);
		});
	}
});
