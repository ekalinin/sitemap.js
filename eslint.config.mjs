import { defineConfig, globalIgnores } from "eslint/config";
import typescriptEslint from "@typescript-eslint/eslint-plugin";
import nodePlugin from "eslint-plugin-n";
import globals from "globals";
import tsParser from "@typescript-eslint/parser";
import path from "node:path";
import { fileURLToPath } from "node:url";
import js from "@eslint/js";
import { FlatCompat } from "@eslint/eslintrc";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const compat = new FlatCompat({
    baseDirectory: __dirname,
    recommendedConfig: js.configs.recommended,
    allConfig: js.configs.all
});

const streamRules = [{
    selector: "CallExpression[callee.property.name='pipe']",
    message: "pipe() does not forward errors. Use pipeline(), or pipeInto() from lib/utils.ts if you return the last stream.",
}, {
    selector: "CallExpression[callee.property.name='emit'][arguments.0.value='error']",
    message: "Emitting 'error' does not stop the stream. Pass the error to the callback, or call destroy(err).",
}, {
    selector: ":matches(AssignmentExpression[left.object.name=/^(opts|options)$/], CallExpression[callee.object.name='Object'][callee.property.name='assign'][arguments.0.name=/^(opts|options)$/])",
    message: "This changes the caller's object. Use a copy, such as super({ ...opts, objectMode: true }).",
}];

const placementRules = [{
    file: "lib/constants.ts",
    selector: "BinaryExpression[operator=/^[<>]=?$/] > Literal[value>1]",
    message: "Name this limit in lib/constants.ts (LIMITS may already have it), and compare with that.",
}, {
    file: "lib/types.ts",
    selector: "ExportNamedDeclaration > :matches(TSInterfaceDeclaration, TSTypeAliasDeclaration, TSEnumDeclaration)[id.name!=/Options$/]",
    message: "Move this type to lib/types.ts. Only the options of a stream or function can stay beside it.",
}, {
    file: "lib/validation.ts",
    selector: "ExportNamedDeclaration > FunctionDeclaration[id.name=/^(validate|is)[A-Z]/], ExportNamedDeclaration > VariableDeclaration > VariableDeclarator[id.name=/^(validate|is)[A-Z]/]",
    message: "Move this check to lib/validation.ts.",
}, {
    file: "lib/errors.ts",
    selector: "ClassDeclaration[superClass.name=/Error$/]",
    message: "Move this error class to lib/errors.ts, and export it from index.ts if callers can receive it.",
}];

const noCodeInTypes = {
    selector: "Program > :matches(FunctionDeclaration, ClassDeclaration, VariableDeclaration), Program > ExportNamedDeclaration > :matches(FunctionDeclaration, ClassDeclaration, VariableDeclaration)",
    message: "lib/types.ts holds only types and enums. Put constants in lib/constants.ts, checks in lib/validation.ts, and helpers in lib/utils.ts.",
};

const syntaxRules = (...files) => [
    ...streamRules,
    ...placementRules
        .filter((rule) => !files.includes(rule.file))
        .map(({ selector, message }) => ({ selector, message })),
    ...(files.length === 1 && files[0] === "lib/types.ts" ? [noCodeInTypes] : []),
];

const local = {
    rules: {
        "pipeline-error": {
            create: (context) => ({
                CallExpression(node) {
                    const name = node.callee.name ?? node.callee.property?.name;
                    const callback = node.arguments.at(-1);
                    if (name !== "pipeline" || !/Function/.test(callback?.type)) {
                        return;
                    }
                    const [error] = callback.params;
                    const used = error && context.sourceCode
                        .getDeclaredVariables(callback)
                        .some((v) => v.name === error.name && v.references.length > 0);
                    if (!used) {
                        context.report({
                            node: callback,
                            message: "This callback ignores the error of the pipeline. Handle it, or use pipeInto() from lib/utils.ts if you return the last stream.",
                        });
                    }
                },
            }),
        },
        "explain-exception": {
            create: (context) => ({
                Program() {
                    for (const comment of context.sourceCode.getAllComments()) {
                        if (/^\s*eslint-disable.*(no-restricted-syntax|local\/)/.test(comment.value) && !/\s--\s*\S/.test(comment.value)) {
                            context.report({
                                loc: comment.loc,
                                message: "Say why this line is a correct exception: add -- and the reason.",
                            });
                        }
                    }
                },
            }),
        },
    },
};

export default defineConfig([globalIgnores([
    "test/",
    "**/__test__",
    "**/__tests__",
    "**/node_modules",
    "node_modules/",
    "**/node_modules/",
    "**/.idea",
    "**/.nyc_output",
    "**/coverage",
    "**/*.d.ts",
    "bin/**/*",
]), {
    extends: compat.extends(
        "eslint:recommended",
        "plugin:@typescript-eslint/eslint-recommended",
        "plugin:@typescript-eslint/recommended",
        "prettier",
        "plugin:prettier/recommended",
    ),

    plugins: {
        "@typescript-eslint": typescriptEslint,
    },

    languageOptions: {
        globals: {
            ...globals.nodeBuiltin,
        },

        parser: tsParser,
        ecmaVersion: 2023,
        sourceType: "module",
    },

    rules: {
        indent: "off",

        "lines-between-class-members": ["error", "always", {
            exceptAfterSingleLine: true,
        }],

        "no-case-declarations": 0,
        "no-console": 0,
        "no-dupe-class-members": "off",
        "no-unused-vars": 0,

        "padding-line-between-statements": ["error", {
            blankLine: "always",
            prev: "multiline-expression",
            next: "multiline-expression",
        }],

        "@typescript-eslint/ban-ts-comment": ["error", {
            "ts-expect-error": "allow-with-description",
        }],

        "@typescript-eslint/explicit-member-accessibility": "off",

        "@typescript-eslint/naming-convention": ["error", {
            selector: "default",
            format: null,
        }, {
            selector: "interface",
            prefix: [],
            format: null,
        }],

        "@typescript-eslint/no-parameter-properties": "off",

        "@typescript-eslint/no-unused-vars": ["error", {
            args: "none",
        }],
    },
}, {
    files: ["**/*.ts"],

    languageOptions: {
        parserOptions: {
            projectService: true,
            tsconfigRootDir: __dirname,
        },
    },

    rules: {
        "@typescript-eslint/no-floating-promises": ["error", {
            allowForKnownSafeCalls: [{
                from: "package",
                package: "node:test",
                name: ["describe", "it"],
            }],
        }],
        "@typescript-eslint/no-misused-promises": "error",
        "@typescript-eslint/only-throw-error": "error",
        "@typescript-eslint/switch-exhaustiveness-check": "error",
    },
}, {
    files: ["lib/**/*.ts", "cli.ts"],
    plugins: { local },

    rules: {
        "no-restricted-syntax": ["error", ...syntaxRules()],
        "local/pipeline-error": "error",
        "local/explain-exception": "error",
    },
}, ...placementRules.map(({ file }) => ({
    files: [file],

    rules: {
        "no-restricted-syntax": ["error", ...syntaxRules(file)],
    },
})), {
    // The entry points of v11 keep their types and checks in their own folders
    files: ["lib/*/**/*.ts"],

    rules: {
        "no-restricted-syntax": ["error", ...syntaxRules("lib/types.ts", "lib/validation.ts", "lib/errors.ts")],
    },
}, {
    files: ["**/*.js", "**/*.mjs"],
    plugins: { n: nodePlugin },

    rules: {
        "@typescript-eslint/explicit-function-return-type": "off",
        "@typescript-eslint/no-var-requires": "off",

        "n/no-missing-import": ["error", {
            allowModules: ["express"],
            tryExtensions: [],
        }],

        "n/no-unsupported-features/node-builtins": ["error", {
            ignores: ["import.meta.dirname"],
        }],
    },
}]);
