import type {
	AbstractSqlQuery,
	AbstractSqlType,
	AddDateDurationNode,
	AddDateNumberNode,
	AliasNode,
	AndNode,
	AnyNode,
	AverageNode,
	CastNode,
	CharacterLengthNode,
	CountNode,
	CrossJoinNode,
	EngineInstance,
	EqualsNode,
	ExistsNode,
	ExtractJSONPathAsTextNode,
	FieldsNode,
	FromNode,
	FromTypeNodes,
	FullJoinNode,
	GreaterThanNode,
	GreaterThanOrEqualNode,
	HavingNode,
	InnerJoinNode,
	InNode,
	IsDistinctFromNode,
	IsNotDistinctFromNode,
	JoinTypeNodes,
	LeftJoinNode,
	LessThanNode,
	LessThanOrEqualNode,
	LfRuleInfo,
	NotEqualsNode,
	NotExistsNode,
	NotInNode,
	NotNode,
	OrNode,
	RightJoinNode,
	SelectNode,
	SelectQueryNode,
	SubtractDateDateNode,
	SubtractDateDurationNode,
	SubtractDateNumberNode,
	SumNode,
	TableNode,
	TextArrayNode,
	ToJSONNode,
	UnionQueryNode,
	WhereNode,
} from './abstract-sql-compiler.js';
import {
	isAliasNode,
	isFieldNode,
	isFromNode,
	isReferencedFieldNode,
	isSelectNode,
	isSelectQueryNode,
	isTableNode,
	isWhereNode,
} from './abstract-sql-compiler.js';
import { AbstractSQLOptimizer } from './abstract-sql-optimizer.js';
import { isAbstractSqlQuery } from './abstract-sql-rules-to-sql.js';

export interface ReferencedFields {
	[alias: string]: string[];
}

export interface ModifiedFields {
	table: string;
	action: keyof RuleReferencedFields[string];
	fields?: string[];
}

export const getReferencedFields: EngineInstance['getReferencedFields'] = (
	ruleBody,
) => {
	const referencedFields = getRuleReferencedFields(ruleBody);

	const result: { [key: string]: string[] } = {};
	for (const key of Object.keys(referencedFields)) {
		result[key] = [...new Set(referencedFields[key].update)];
	}
	return result;
};

export interface RuleReferencedFields {
	[alias: string]: {
		create: string[];
		update: string[];
		delete: string[];
	};
}
enum IsSafe {
	Insert = 'ins',
	Delete = 'del',
	Unknown = '',
}
type StarSources = { scope: RuleReferencedScope; aliases: string[] };
type RuleReferencedScope = {
	[aliasName: string]: {
		tableName: string;
		isSafe: IsSafe;
		// The aliases, and their scope, that a derived table selects all fields of via `*`
		starSources?: StarSources;
	};
};
const joinNodeTypes = new Set([
	'Join',
	'LeftJoin',
	'RightJoin',
	'FullJoin',
	'CrossJoin',
]);
const isJoinNode = (n: AbstractSqlType): n is JoinTypeNodes =>
	joinNodeTypes.has(n[0]);
const getRuleReferencedScope = (
	rulePart: AbstractSqlQuery,
	scope: RuleReferencedScope,
	isSafe: IsSafe,
): { scope: RuleReferencedScope; currentlyScopedAliases: string[] } => {
	const currentlyScopedAliases: string[] = [];
	scope = { ...scope };
	// The froms are compiled before the joins, which then chain onto the last from in order
	const sourceNodes = [
		...rulePart.filter(isFromNode),
		...rulePart.filter(isJoinNode),
	];
	for (const node of sourceNodes) {
		// Every row of a join's preserved side produces result rows of its own, either
		// matched or null extended, which no other row of that side affects. So, whatever
		// the `ON`/`WHERE` conditions are, inserting rows into it can only add result rows
		// and deleting them can only remove result rows, exactly as for a table in the from.
		// Rows of the nullable side however can turn null extended rows into matched rows
		// and vice versa, which can affect the result in either direction (eg an `IS NULL`
		// anti-join), so we treat the nullable side as unknown
		let nodeIsSafe = isSafe;
		switch (node[0]) {
			case 'LeftJoin':
				nodeIsSafe = IsSafe.Unknown;
				break;
			case 'FullJoin':
				nodeIsSafe = IsSafe.Unknown;
			// eslint-disable-next-line no-fallthrough -- Fallthrough
			case 'RightJoin':
				// We treat everything before a right/full join as its nullable side. Only the last
				// from and the joins after it really are, as `FROM a, b RIGHT JOIN c` binds as
				// `a, (b RIGHT JOIN c)`, but treating the other froms as unknown as well is still
				// sound, it only means they're tracked for more operations than necessary
				for (const alias of currentlyScopedAliases) {
					scope[alias] = { ...scope[alias], isSafe: IsSafe.Unknown };
				}
				break;
		}
		const nested = node[1];
		if (nested[0] === 'Alias') {
			const [, from, alias] = nested;
			if (typeof alias !== 'string') {
				throw new Error('Cannot handle non-string aliases');
			}
			currentlyScopedAliases.push(alias);
			switch (from[0]) {
				case 'Table':
					scope[alias] = { tableName: from[1], isSafe: nodeIsSafe };
					break;
				case 'SelectQuery':
					// Ignore SelectQuery in the From as we'll handle any fields it selects
					// when we recurse in, apart from those it selects via `*`. With true scope
					// handling however we could prune fields that don't affect the end result
					// and avoid false positives
					scope[alias] = {
						tableName: '',
						isSafe: nodeIsSafe,
						starSources: getStarSources(from),
					};
					break;
				default:
					throw new Error(`Cannot handle aliased ${from[0]} nodes`);
			}
		} else if (nested[0] === 'Table') {
			currentlyScopedAliases.push(nested[1]);
			scope[nested[1]] = { tableName: nested[1], isSafe: nodeIsSafe };
		} else {
			throw Error(`Unsupported FromNode for scoping: ${nested[0]}`);
		}
	}
	return { scope, currentlyScopedAliases };
};
// Fields that a derived table selects via `*` are never referenced inside of it, so record
// which of its tables they can come from for references to them to be forwarded to
const getStarSources = (derivedQuery: SelectQueryNode): StarSources => {
	const derivedScope = getRuleReferencedScope(derivedQuery, {}, IsSafe.Unknown);
	const aliases: string[] = [];
	for (const field of derivedQuery.find(isSelectNode)?.[1] ?? []) {
		if (isFieldNode(field) && field[1] === '*') {
			aliases.push(...derivedScope.currentlyScopedAliases);
		} else if (isReferencedFieldNode(field) && field[2] === '*') {
			if (derivedScope.scope[field[1]] == null) {
				throw new Error(`Cannot resolve '${field[1]}.*' in derived table`);
			}
			aliases.push(field[1]);
		}
	}
	return { scope: derivedScope.scope, aliases };
};
const getTableReferences = (
	referencedFields: RuleReferencedFields,
	tableName: string,
) =>
	(referencedFields[tableName] ??= {
		create: [],
		update: [],
		delete: [],
	});
const addReference = (
	referencedFields: RuleReferencedFields,
	scope: RuleReferencedScope,
	aliasName: string,
	fieldName: string,
) => {
	const a = scope[aliasName];
	if (a.tableName === '') {
		// The scoped tableName is empty in the case of an aliased from query and those fields
		// will be covered when we recurse into them, except for those it selects via `*`, which
		// are never referenced inside it, so we forward the reference to the tables that they
		// could come from
		if (a.starSources != null) {
			for (const starAlias of a.starSources.aliases) {
				addReference(
					referencedFields,
					a.starSources.scope,
					starAlias,
					fieldName,
				);
			}
		}
	} else {
		const tableRefs = getTableReferences(referencedFields, a.tableName);
		if (a.isSafe !== IsSafe.Insert) {
			tableRefs.create.push(fieldName);
		}
		if (a.isSafe !== IsSafe.Delete) {
			tableRefs.delete.push(fieldName);
		}
		tableRefs.update.push(fieldName);
	}
};
const $getRuleReferencedFields = (
	referencedFields: RuleReferencedFields,
	rulePart: AbstractSqlQuery,
	isSafe: IsSafe,
	{
		scope,
		currentlyScopedAliases,
	}: ReturnType<typeof getRuleReferencedScope> = {
		scope: {},
		currentlyScopedAliases: [],
	},
	isSelectListItem = false,
) => {
	if (!Array.isArray(rulePart)) {
		return;
	}
	switch (rulePart[0]) {
		case 'SelectQuery':
			if (rulePart.some((node) => node[0] === 'Having')) {
				// The aggregates of a `HAVING` see every row of the group, so any table that
				// contributes rows to it, including through subqueries in the `WHERE`, can
				// affect the result in either direction, eg with `HAVING SUM(b.y) < 3`
				// deleting rows of another selected table removes rows from the sum
				isSafe = IsSafe.Unknown;
			}
			// Update the current scope before trying to resolve field references
			({ scope, currentlyScopedAliases } = getRuleReferencedScope(
				rulePart,
				scope,
				isSafe,
			));
			rulePart.forEach((node: AbstractSqlQuery) => {
				$getRuleReferencedFields(referencedFields, node, isSafe, {
					scope,
					currentlyScopedAliases,
				});
			});
			// Inserting/deleting rows of a table in the from can affect the rule even when
			// none of its fields are referenced, eg `NOT EXISTS (SELECT 1 FROM a, b WHERE b.x = 1)`,
			// so make sure those operations are tracked for every table we select from.
			// We use '' as it means that only operations that affect every field will match against it
			for (const aliasName of currentlyScopedAliases) {
				const { tableName, isSafe: aliasIsSafe } = scope[aliasName];
				if (tableName === '') {
					continue;
				}
				const tableRefs = getTableReferences(referencedFields, tableName);
				if (aliasIsSafe !== IsSafe.Insert && tableRefs.create.length === 0) {
					tableRefs.create.push('');
				}
				if (aliasIsSafe !== IsSafe.Delete && tableRefs.delete.length === 0) {
					tableRefs.delete.push('');
				}
			}
			return;
		case 'ReferencedField': {
			const [, aliasName, fieldName] = rulePart;
			if (typeof aliasName !== 'string' || typeof fieldName !== 'string') {
				throw new Error(`Invalid ReferencedField: ${rulePart}`);
			}
			if (fieldName === '*') {
				if (!isSelectListItem) {
					throw new Error(
						`Cannot get the referenced fields of a whole row reference used as a value: '${aliasName}.*'`,
					);
				}
				// It only matters through the fields it selects, see the `Select` case
				return;
			}
			addReference(referencedFields, scope, aliasName, fieldName);
			return;
		}
		case 'Field': {
			const [, fieldName] = rulePart;
			if (typeof fieldName !== 'string') {
				throw new Error(`Invalid ReferencedField: ${rulePart}`);
			}
			if (fieldName === '*') {
				if (!isSelectListItem) {
					throw new Error(
						`Cannot get the referenced fields of a whole row reference used as a value: '*'`,
					);
				}
				// It only matters through the fields it selects, see the `Select` case
				return;
			}
			for (const aliasName of Object.keys(scope)) {
				// We assume any unreferenced field can come from any of the scoped tables
				addReference(referencedFields, scope, aliasName, fieldName);
			}
			return;
		}
		case 'Not':
		case 'NotExists':
			// When hitting a `Not` we invert the safety rule
			if (isSafe === IsSafe.Insert) {
				isSafe = IsSafe.Delete;
			} else if (isSafe === IsSafe.Delete) {
				isSafe = IsSafe.Insert;
			}
		// eslint-disable-next-line no-fallthrough -- Fallthrough
		case 'Where':
		case 'And':
		case 'Exists':
			rulePart.forEach((node: AbstractSqlQuery) => {
				$getRuleReferencedFields(referencedFields, node, isSafe, {
					scope,
					currentlyScopedAliases,
				});
			});
			return;
		case 'Select':
			// A `*` in a select list only matters through the fields it selects, which are either
			// tracked where they are referenced (for a derived table, see `getStarSources`) or
			// can't affect the rule (for an `EXISTS`), and through the rows of its tables, whose
			// inserts and deletes are tracked for every select, so it adds no references itself.
			// This doesn't cover a subquery used as a value,
			// eg `x IN (SELECT * FROM t)`, but that is only valid when `t` has a single field.
			// Used as a value anywhere else, eg `f(t.*)`, it depends on every field of the table
			// but we don't know which those are, so we throw instead and the rule is then checked
			// for every operation
			for (const node of rulePart[1] as AbstractSqlQuery[]) {
				$getRuleReferencedFields(
					referencedFields,
					node,
					IsSafe.Unknown,
					{ scope, currentlyScopedAliases },
					true,
				);
			}
			return;
		case 'Count':
			if (rulePart[1] !== '*') {
				throw new Error(
					'Only COUNT(*) is supported for rule referenced fields',
				);
			}
			for (const aliasName of currentlyScopedAliases) {
				// We use '' as it means that only operations that affect every field will match against it
				addReference(referencedFields, scope, aliasName, '');
			}
			return;
		default:
			rulePart.forEach((node: AbstractSqlQuery) => {
				$getRuleReferencedFields(referencedFields, node, IsSafe.Unknown, {
					scope,
					currentlyScopedAliases,
				});
			});
	}
};
// Whether the rule is of the form `(SELECT COUNT(*) ...) = 0`, which is equivalent to `NOT EXISTS (SELECT ...)`
const isCountEqualsZeroRule = (
	ruleBody: AbstractSqlQuery,
): ruleBody is ['Equals', SelectQueryNode, ['Number', 0]] => {
	if (
		ruleBody[0] !== 'Equals' ||
		!isSelectQueryNode(ruleBody[1]) ||
		ruleBody[2][0] !== 'Number' ||
		ruleBody[2][1] !== 0
	) {
		return false;
	}
	const select = ruleBody[1].find(isSelectNode);
	return (
		select?.[1].length === 1 &&
		select[1][0][0] === 'Count' &&
		select[1][0][1] === '*'
	);
};

export const getRuleReferencedFields: EngineInstance['getRuleReferencedFields'] =
	(ruleBody) => {
		ruleBody = AbstractSQLOptimizer(ruleBody);
		const referencedFields: RuleReferencedFields = {};
		if (isCountEqualsZeroRule(ruleBody)) {
			const select = ruleBody[1].find(isSelectNode)!;
			select[1] = [];
			$getRuleReferencedFields(referencedFields, ruleBody[1], IsSafe.Delete);
		} else {
			$getRuleReferencedFields(referencedFields, ruleBody, IsSafe.Insert);
		}
		for (const tableName of Object.keys(referencedFields)) {
			const tableRefs = referencedFields[tableName];
			for (const method of Object.keys(tableRefs) as Array<
				keyof typeof tableRefs
			>) {
				tableRefs[method] = [...new Set(tableRefs[method])];
			}
		}

		return referencedFields;
	};

const checkQuery = (query: AbstractSqlQuery): ModifiedFields | undefined => {
	const queryType = query[0];
	if (!['InsertQuery', 'UpdateQuery', 'DeleteQuery'].includes(queryType)) {
		return;
	}

	const froms = query.filter(isFromNode);
	if (froms.length !== 1) {
		return;
	}

	let table = froms[0][1];
	if (isAliasNode(table)) {
		table = table[1];
	}

	let tableName: string;
	if (isTableNode(table)) {
		tableName = table[1];
	} else if (typeof table === 'string') {
		// Deprecated: Remove this when we drop implicit tables
		tableName = table;
	} else {
		return;
	}

	if (queryType === 'InsertQuery') {
		return { table: tableName, action: 'create' };
	}
	if (queryType === 'DeleteQuery') {
		return { table: tableName, action: 'delete' };
	}

	const fields = query
		.filter((v): v is FieldsNode => v?.[0] === 'Fields')
		.flatMap((v) => v[1]);
	return { table: tableName, action: 'update', fields };
};
export const getModifiedFields: EngineInstance['getModifiedFields'] = (
	abstractSqlQuery: AbstractSqlQuery,
) => {
	if (abstractSqlQuery[0] === 'UpsertQuery') {
		return abstractSqlQuery.slice(1).map(checkQuery);
	} else if (Array.isArray(abstractSqlQuery[0])) {
		return abstractSqlQuery.map(checkQuery);
	} else {
		return checkQuery(abstractSqlQuery);
	}
};

// TS requires this to be a funtion declaration
function assertAbstractSqlIsNotLegacy(
	abstractSql: AbstractSqlType,
): asserts abstractSql is AbstractSqlQuery {
	if (!isAbstractSqlQuery(abstractSql)) {
		throw new Error(
			'cannot introspect into the string form of AbstractSqlQuery',
		);
	}
}

// Find how many times an abstract sql fragment selects from the given table.
// Nodes that aren't explicitly handled have all of their arguments searched, which
// can only ever over count (eg a `Table` used as a type), and over counting is safe
// as it just means that we won't narrow
const countTableSelects = (
	abstractSql: AbstractSqlQuery,
	table: string,
): number => {
	assertAbstractSqlIsNotLegacy(abstractSql);
	let sum = 0;
	switch (abstractSql[0]) {
		// Unary nodes
		case 'Alias':
		case 'Any':
		case 'Average':
		case 'Cast':
		case 'CharacterLength':
		case 'CrossJoin':
		case 'Exists':
		case 'From':
		case 'Having':
		case 'Lower':
		case 'Not':
		case 'NotExists':
		case 'Sum':
		case 'ToJSON':
		case 'Where': {
			const unaryOperation = abstractSql as
				| AliasNode<FromTypeNodes>
				| AnyNode
				| AverageNode
				| CastNode
				| CharacterLengthNode
				| CrossJoinNode
				| ExistsNode
				| FromNode
				| HavingNode
				| NotExistsNode
				| NotNode
				| SumNode
				| ToJSONNode
				| WhereNode;
			assertAbstractSqlIsNotLegacy(unaryOperation[1]);

			return countTableSelects(unaryOperation[1], table);
		}
		// `COUNT` is an unary function but we only support the `COUNT(*)` form
		case 'Count': {
			const countNode = abstractSql as CountNode;
			if (countNode[1] !== '*') {
				throw new Error('Only COUNT(*) is supported');
			}

			return 0;
		}
		// Binary nodes
		case 'AddDateDuration':
		case 'AddDateNumber':
		case 'Equals':
		case 'ExtractJSONPathAsText':
		case 'GreaterThan':
		case 'GreaterThanOrEqual':
		case 'IsDistinctFrom':
		case 'IsNotDistinctFrom':
		case 'LessThan':
		case 'LessThanOrEqual':
		case 'NotEquals':
		case 'SubtractDateDate':
		case 'SubtractDateDuration':
		case 'SubtractDateNumber': {
			const binaryOperation = abstractSql as
				| AddDateDurationNode
				| AddDateNumberNode
				| EqualsNode
				| ExtractJSONPathAsTextNode
				| GreaterThanNode
				| GreaterThanOrEqualNode
				| IsDistinctFromNode
				| IsNotDistinctFromNode
				| LessThanNode
				| LessThanOrEqualNode
				| NotEqualsNode
				| SubtractDateDateNode
				| SubtractDateDurationNode
				| SubtractDateNumberNode;
			const leftOperand = binaryOperation[1];
			assertAbstractSqlIsNotLegacy(leftOperand);
			const rightOperand = binaryOperation[2];
			assertAbstractSqlIsNotLegacy(rightOperand);

			return (
				countTableSelects(leftOperand, table) +
				countTableSelects(rightOperand, table)
			);
		}
		// Binary nodes with optional `ON` second argument
		case 'FullJoin':
		case 'Join':
		case 'LeftJoin':
		case 'RightJoin': {
			const joinNode = abstractSql as
				FullJoinNode | InnerJoinNode | LeftJoinNode | RightJoinNode;
			assertAbstractSqlIsNotLegacy(joinNode[1]);
			if (joinNode[2] !== undefined) {
				assertAbstractSqlIsNotLegacy(joinNode[2][1]);
				sum = countTableSelects(joinNode[2][1], table);
			}

			return sum + countTableSelects(joinNode[1], table);
		}
		// n-ary nodes
		case 'And':
		case 'Or':
		case 'SelectQuery':
		case 'TextArray':
		case 'UnionQuery': {
			const selectQueryNode = abstractSql as
				AndNode | OrNode | SelectQueryNode | TextArrayNode | UnionQueryNode;
			for (const arg of selectQueryNode.slice(1)) {
				assertAbstractSqlIsNotLegacy(arg);
				sum += countTableSelects(arg, table);
			}

			return sum;
		}
		// n-ary nodes but the slice starts at the third argument
		case 'In':
		case 'NotIn': {
			const inNode = abstractSql as InNode | NotInNode;
			for (const arg of inNode.slice(2)) {
				assertAbstractSqlIsNotLegacy(arg);
				sum += countTableSelects(arg, table);
			}

			return sum;
		}
		// n-ary-like node
		case 'Select': {
			const selectNode = abstractSql as SelectNode;
			for (const arg of selectNode[1]) {
				assertAbstractSqlIsNotLegacy(arg);
				sum += countTableSelects(arg, table);
			}

			return sum;
		}
		// Uninteresting atomic nodes
		case 'Bind':
		case 'Boolean':
		case 'Date':
		case 'Duration':
		case 'EmbeddedText':
		case 'Field':
		case 'GroupBy':
		case 'Integer':
		case 'Null':
		case 'Number':
		case 'Real':
		case 'ReferencedField':
		case 'Text':
			return 0;

		// The atomic node we're looking for: a table selection
		case 'Table': {
			const tableNode = abstractSql as TableNode;

			if (tableNode[1] === table) {
				return 1;
			} else {
				return 0;
			}
		}
		default:
			// This includes index 0 in case this is a list of nodes rather than a node
			for (const arg of abstractSql) {
				if (isAbstractSqlQuery(arg)) {
					sum += countTableSelects(arg, table);
				}
			}

			return sum;
	}
};

// TODO:
// - This function only narrows the root table of the rule. This is always
//   safe when the root table isn't selected from more than once and it is not
//   negated in the LF. Right now we conservatively check for the former but
//   not the second. The negative forms (e.g. it is forbidden that ...) are
//   not fully supported anyway.
// - Removing multiple candidates selecting from the same database table to
//   avoid visibility issues is too conservative. The correct criteria is to
//   just remove any that are present in at least 2 disjoint subqueries.
//   Because in this case the problem is that in those cases there is not a
//   single place in the query that has visibility inside both disjoint
//   subqueries and that is a requirement for adding the corrent binds for
//   narrowing.
// - We assume the ID column is named "id".
// - This is a very restricted implementation of narrowing which could be
//   expanded to cover more situations.
//
// This function modifies `abstractSql` in place.
export const insertAffectedIdsBinds = (
	abstractSql: AbstractSqlQuery,
	lfRuleInfo: LfRuleInfo,
) => {
	const rootTableSelectCount = countTableSelects(
		abstractSql,
		lfRuleInfo.root.table,
	);
	if (rootTableSelectCount !== 1) {
		return;
	}

	const narrowing: OrNode = [
		'Or',
		['Equals', ['Bind', lfRuleInfo.root.table], ['EmbeddedText', '{}']],
		[
			'Equals',
			['ReferencedField', lfRuleInfo.root.alias, 'id'],
			['Any', ['Bind', lfRuleInfo.root.table], 'Integer'],
		],
	];

	// Narrowing is only safe for queries of the form:
	if (
		// SELECT (SELECT COUNT(*) ...) = 0
		isCountEqualsZeroRule(abstractSql) ||
		// SELECT NOT EXISTS (SELECT ...)
		(abstractSql[0] === 'NotExists' && abstractSql[1][0] === 'SelectQuery')
	) {
		const selectQueryNode = abstractSql[1] as SelectQueryNode;
		const whereNode = selectQueryNode.slice(1).find(isWhereNode);
		if (whereNode === undefined) {
			selectQueryNode.push(['Where', narrowing]);
		} else {
			whereNode[1] = ['And', whereNode[1], narrowing];
		}
	}
	// Any other rule, eg `(SELECT COUNT(*) ...) = 2` from `It is necessary that exactly 2 ...` or
	// `(SELECT COUNT(*) ...) >= 2` from `It is necessary that at least 2 ...`, depends on the rows
	// that were not affected as well so we leave it to always check the whole table
};
