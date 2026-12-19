import { defineConfig, globalIgnores } from "eslint/config";
import typescriptEslint from "@typescript-eslint/eslint-plugin";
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
    selector: "CallExpression:matches([callee.name='pipeline'], [callee.property.name='pipeline']) > :function:last-child:matches([params.length=0], [body.body.length=0], :has(> Identifier.body[name='undefined']))",
    message: "This callback ignores the error of the pipeline. Handle it, or use pipeInto() from lib/utils.ts if you return the last stream.",
}, {
    selector: "CallExpression[callee.property.name='emit'][arguments.0.value='error']",
    message: "Emitting 'error' does not stop the stream. Pass the error to the callback, or call destroy(err).",
}, {
    selector: ":matches(AssignmentExpression[left.object.name=/^(opts|options)$/], CallExpression[callee.object.name='Object'][callee.property.name='assign'][arguments.0.name=/^(opts|options)$/])",
    message: "This changes the caller's object. Use a copy, such as super({ ...opts, objectMode: true }).",
}];

const exportedTypeRule = {
    selector: ":matches(ExportNamedDeclaration, ExportDefaultDeclaration) > :matches(TSInterfaceDeclaration, TSTypeAliasDeclaration, TSEnumDeclaration)",
    message: "Declare exported types in lib/types.ts. If this file must export the name too, import it and write export type { Name }.",
};

const validatorRule = {
    selector: ":matches(FunctionDeclaration, VariableDeclarator:matches([init.type='ArrowFunctionExpression'], [init.type='FunctionExpression']))[id.name=/^(isValid|validate)[A-Z]/]",
    message: "Declare validators in lib/validation.ts and import them from there.",
};

const typeOnlyImportRule = {
    selector: ":matches(ImportDeclaration[importKind!='type'], ExportNamedDeclaration[source][exportKind!='type'], ExportAllDeclaration[exportKind!='type'])",
    message: "lib/types.ts must not load other modules. Use import type, and keep code out of this file.",
};

// ESLint replaces this list, instead of merging it, when a later entry matches
// the same file. Build every entry here so that none loses the stream rules.
const restrictSyntax = (files, ...rules) => ({
    files,

    rules: {
        "no-restricted-syntax": ["error", ...streamRules, ...rules],
    },
});

const importLayers = [["types"], ["constants", "errors"], ["logger"], ["validation"], ["sitemap-xml"], ["utils"]];

// typeOnlyImportRule covers the first layer: a type may refer to a stream class.
const importLayerConfigs = importLayers.slice(1).map((names, i) => {
    const earlier = importLayers.slice(0, i + 1).flat();

    return {
        files: names.map((name) => `lib/${name}.ts`),

        rules: {
            "no-restricted-imports": ["error", {
                patterns: [{
                    regex: `^\\.(?!/(${earlier.join("|")})\\.js$)`,
                    message: `This can form an import cycle. From lib/, this file may import only ${earlier.join(", ")}. Move the code you need to one of those files.`,
                }],
            }],
        },
    };
});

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
            ...globals.node,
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
},
restrictSyntax(["cli.ts"]),
restrictSyntax(["lib/**/*.ts"], exportedTypeRule, validatorRule),
restrictSyntax(["lib/types.ts"], validatorRule, typeOnlyImportRule),
restrictSyntax(["lib/validation.ts"], exportedTypeRule),
...importLayerConfigs,
{
    files: ["**/*.js"],

    rules: {
        "@typescript-eslint/explicit-function-return-type": "off",
        "@typescript-eslint/no-var-requires": "off",
    },
}]);
