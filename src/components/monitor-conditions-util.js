/**
 * Get the available operators for a condition variable.
 * @param {object[]} conditionVariables List of available condition variables
 * @param {string|null} variableId Variable identifier
 * @returns {object[]} Operators for the variable
 */
export function getVariableOperators(conditionVariables, variableId) {
    return conditionVariables.find((v) => v.id === variableId)?.operators ?? [];
}

/**
 * Create a new default condition expression model.
 * @param {object[]} conditionVariables List of available condition variables
 * @returns {object} Condition expression model
 */
export function createCondition(conditionVariables) {
    const firstVariable = conditionVariables[0]?.id || null;
    const firstOperator = getVariableOperators(conditionVariables, firstVariable)[0] || null;
    return {
        type: "expression",
        variable: firstVariable,
        operator: firstOperator?.id || null,
        value: "",
        andOr: "and",
    };
}

/**
 * Create a new default condition group model.
 * @param {object[]} conditionVariables List of available condition variables
 * @returns {object} Condition group model
 */
export function createConditionGroup(conditionVariables) {
    return {
        type: "group",
        children: [createCondition(conditionVariables)],
        andOr: "and",
    };
}
