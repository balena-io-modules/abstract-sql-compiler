import { stripIndent } from 'common-tags';
import test from './test.ts';

describe('NOT of a comparison with ANY should not flip the comparison', () => {
	test(
		[
			'SelectQuery',
			['Select', []],
			['From', ['Table', 'table']],
			[
				'Where',
				[
					'Not',
					[
						'Equals',
						['ReferencedField', 'table', 'field1'],
						['Any', ['Bind', 'a'], 'Integer'],
					],
				],
			],
		],
		[['Bind', 'a']],
		(result, sqlEquals) => {
			// `!= ANY` would be true as soon as one element differs
			it('should keep the NOT around = ANY', () => {
				sqlEquals(
					result,
					stripIndent`
						SELECT 1
						FROM "table"
						WHERE NOT (
							"table"."field1" = ANY(CAST($1 AS INTEGER[]))
						)
					`,
				);
			});
		},
	);

	test(
		[
			'SelectQuery',
			['Select', []],
			['From', ['Table', 'table']],
			[
				'Where',
				[
					'Not',
					[
						'NotEquals',
						['ReferencedField', 'table', 'field1'],
						['Any', ['Bind', 'a'], 'Integer'],
					],
				],
			],
		],
		[['Bind', 'a']],
		(result, sqlEquals) => {
			// `= ANY` would be true as soon as one element matches
			it('should keep the NOT around != ANY', () => {
				sqlEquals(
					result,
					stripIndent`
						SELECT 1
						FROM "table"
						WHERE NOT (
							"table"."field1" != ANY(CAST($1 AS INTEGER[]))
						)
					`,
				);
			});
		},
	);
});

describe('OR EQUALs with ANY should not be merged into an IN statement', () => {
	test(
		[
			'SelectQuery',
			['Select', []],
			['From', ['Table', 'table']],
			[
				'Where',
				[
					'Or',
					[
						'Equals',
						['ReferencedField', 'table', 'field1'],
						['Any', ['Bind', 'a'], 'Integer'],
					],
					[
						'Equals',
						['ReferencedField', 'table', 'field1'],
						['Any', ['Bind', 'b'], 'Integer'],
					],
				],
			],
		],
		[
			['Bind', 'a'],
			['Bind', 'b'],
		],
		(result, sqlEquals) => {
			it('should keep the = ANY comparisons separate', () => {
				sqlEquals(
					result,
					stripIndent`
						SELECT 1
						FROM "table"
						WHERE ("table"."field1" = ANY(CAST($1 AS INTEGER[]))
						OR "table"."field1" = ANY(CAST($2 AS INTEGER[])))
					`,
				);
			});
		},
	);

	test(
		[
			'SelectQuery',
			['Select', []],
			['From', ['Table', 'table']],
			[
				'Where',
				[
					'Or',
					[
						'Equals',
						['ReferencedField', 'table', 'field1'],
						['Any', ['Bind', 'a'], 'Integer'],
					],
					['Equals', ['ReferencedField', 'table', 'field1'], ['Integer', 1]],
					['Equals', ['ReferencedField', 'table', 'field1'], ['Integer', 2]],
				],
			],
		],
		[['Bind', 'a']],
		(result, sqlEquals) => {
			it('should only merge the other EQUALs into an IN statement', () => {
				sqlEquals(
					result,
					stripIndent`
						SELECT 1
						FROM "table"
						WHERE ("table"."field1" IN (1, 2)
						OR "table"."field1" = ANY(CAST($1 AS INTEGER[])))
					`,
				);
			});
		},
	);

	test(
		[
			'SelectQuery',
			['Select', []],
			['From', ['Table', 'table']],
			[
				'Where',
				[
					'Or',
					[
						'Equals',
						['ReferencedField', 'table', 'field1'],
						['Any', ['Bind', 'a'], 'Integer'],
					],
					[
						'In',
						['ReferencedField', 'table', 'field1'],
						['Integer', 1],
						['Integer', 2],
					],
				],
			],
		],
		[['Bind', 'a']],
		(result, sqlEquals) => {
			it('should not add to an existing IN statement', () => {
				sqlEquals(
					result,
					stripIndent`
						SELECT 1
						FROM "table"
						WHERE ("table"."field1" = ANY(CAST($1 AS INTEGER[]))
						OR "table"."field1" IN (1, 2))
					`,
				);
			});
		},
	);
});

describe('AND NOT EQUALs with ANY should not be merged into a NOT IN statement', () => {
	test(
		[
			'SelectQuery',
			['Select', []],
			['From', ['Table', 'table']],
			[
				'Where',
				[
					'And',
					[
						'NotEquals',
						['ReferencedField', 'table', 'field1'],
						['Any', ['Bind', 'a'], 'Integer'],
					],
					[
						'NotEquals',
						['ReferencedField', 'table', 'field1'],
						['Any', ['Bind', 'b'], 'Integer'],
					],
				],
			],
		],
		[
			['Bind', 'a'],
			['Bind', 'b'],
		],
		(result, sqlEquals) => {
			it('should keep the != ANY comparisons separate', () => {
				sqlEquals(
					result,
					stripIndent`
						SELECT 1
						FROM "table"
						WHERE "table"."field1" != ANY(CAST($1 AS INTEGER[]))
						AND "table"."field1" != ANY(CAST($2 AS INTEGER[]))
					`,
				);
			});
		},
	);

	test(
		[
			'SelectQuery',
			['Select', []],
			['From', ['Table', 'table']],
			[
				'Where',
				[
					'And',
					[
						'NotEquals',
						['ReferencedField', 'table', 'field1'],
						['Any', ['Bind', 'a'], 'Integer'],
					],
					['NotEquals', ['ReferencedField', 'table', 'field1'], ['Integer', 1]],
					['NotEquals', ['ReferencedField', 'table', 'field1'], ['Integer', 2]],
				],
			],
		],
		[['Bind', 'a']],
		(result, sqlEquals) => {
			it('should only merge the other NOT EQUALs into a NOT IN statement', () => {
				sqlEquals(
					result,
					stripIndent`
						SELECT 1
						FROM "table"
						WHERE "table"."field1" NOT IN (1, 2)
						AND "table"."field1" != ANY(CAST($1 AS INTEGER[]))
					`,
				);
			});
		},
	);

	test(
		[
			'SelectQuery',
			['Select', []],
			['From', ['Table', 'table']],
			[
				'Where',
				[
					'And',
					[
						'NotEquals',
						['ReferencedField', 'table', 'field1'],
						['Any', ['Bind', 'a'], 'Integer'],
					],
					[
						'NotIn',
						['ReferencedField', 'table', 'field1'],
						['Integer', 1],
						['Integer', 2],
					],
				],
			],
		],
		[['Bind', 'a']],
		(result, sqlEquals) => {
			it('should not add to an existing NOT IN statement', () => {
				sqlEquals(
					result,
					stripIndent`
						SELECT 1
						FROM "table"
						WHERE "table"."field1" != ANY(CAST($1 AS INTEGER[]))
						AND "table"."field1" NOT IN (1, 2)
					`,
				);
			});
		},
	);
});
