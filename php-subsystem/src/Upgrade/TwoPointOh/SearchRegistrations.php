<?php

namespace Flarum\CliPhpSubsystem\Upgrade\TwoPointOh;

use PhpParser\Node;

/**
 * What 1.x's Filter and SimpleFlarumSearch extenders register, by the
 * searcher 2.0's SearchDriver extender registers it with. The names must
 * have been resolved, as NameResolver does.
 */
class SearchRegistrations
{
    /** 2.0's extender for them, as ExtenderUtil takes it. */
    public const DRIVER = [
        'className' => '\\Flarum\\Extend\\SearchDriver',
        'args' => [
            [
                'type' => 'class_const',
                'value' => '\\Flarum\\Search\\Database\\DatabaseSearchDriver',
                'auxiliaryValue' => 'class',
            ],
        ],
    ];

    /** The methods of each 1.x extender, and what each registers. */
    protected const METHODS = [
        'Flarum\\Extend\\Filter' => [
            'addFilter' => 'filters',
            'addFilterMutator' => 'mutators',
        ],
        'Flarum\\Extend\\SimpleFlarumSearch' => [
            'addGambit' => 'filters',
            'addSearchMutator' => 'mutators',
            'setFullTextGambit' => 'fulltext',
        ],
    ];

    /**
     * searcher => [
     *     'filters' => Node\Expr[],
     *     'mutators' => Node\Expr[],
     *     'fulltext' => string,
     * ]
     */
    public array $searchers = [];

    /**
     * Collects what an extender registers, when it is one of 1.x's search
     * extenders and calls only their methods: whether it was.
     */
    public function collect(Node\Expr $extender): bool
    {
        $calls = [];

        while ($extender instanceof Node\Expr\MethodCall) {
            array_unshift($calls, $extender);
            $extender = $extender->var;
        }

        if (! $extender instanceof Node\Expr\New_ || ! $extender->class instanceof Node\Name || $calls === []) {
            return false;
        }

        $methods = self::METHODS[$this->resolved($extender->class)] ?? null;
        $searcher = $methods ? $this->searcher($extender) : null;

        if ($searcher === null) {
            return false;
        }

        foreach ($calls as $call) {
            if (! $call->name instanceof Node\Identifier || ! isset($methods[$call->name->name]) || ! isset($call->args[0]) || ! $call->args[0] instanceof Node\Arg) {
                return false;
            }
        }

        foreach ($calls as $call) {
            $this->register($searcher, $methods[$call->name->name], $this->asFilter($call->args[0]->value));
        }

        return true;
    }

    /**
     * The searchers, with those 1.x named twice under the same class name
     * (a filterer's, guessed from its name, and the searcher's own) merged
     * into the searcher's own.
     */
    public function searchers(): array
    {
        $merged = new self();

        foreach ($this->searchers as $searcher => $registered) {
            $name = $this->shortName($searcher);

            foreach ($this->searchers as $other => $_) {
                if ($other !== $searcher && $this->shortName($other) === $name && strpos($searcher, 'Filter') !== false) {
                    $searcher = $other;
                    break;
                }
            }

            foreach (['filters', 'mutators'] as $kind) {
                foreach ($registered[$kind] ?? [] as $expr) {
                    $merged->register($searcher, $kind, $expr);
                }
            }

            if (isset($registered['fulltext'])) {
                $merged->searchers[$searcher]['fulltext'] = $registered['fulltext'];
            }
        }

        return $merged->searchers;
    }

    /**
     * The calls that register them with 2.0's SearchDriver extender, as
     * ExtenderUtil takes them.
     */
    public static function methodCalls(array $searchers): array
    {
        $calls = [];
        $class = fn (string $name) => ['type' => 'class_const', 'value' => $name, 'auxiliaryValue' => 'class'];

        foreach ($searchers as $searcher => $registered) {
            foreach ($registered['filters'] ?? [] as $filter) {
                $calls[] = ['methodName' => 'addFilter', 'args' => [$class($searcher), ['type' => 'raw', 'value' => $filter]]];
            }

            foreach ($registered['mutators'] ?? [] as $mutator) {
                $calls[] = ['methodName' => 'addMutator', 'args' => [$class($searcher), ['type' => 'raw', 'value' => $mutator]]];
            }

            if (isset($registered['fulltext'])) {
                $calls[] = ['methodName' => 'setFulltext', 'args' => [$class($searcher), $class($registered['fulltext'])]];
            }
        }

        return $calls;
    }

    /** The searcher an extender's registrations are for, in 2.0. */
    protected function searcher(Node\Expr\New_ $extender): ?string
    {
        $arg = $extender->args[0] ?? null;

        if (! $arg instanceof Node\Arg) {
            return null;
        }

        if ($arg->value instanceof Node\Expr\ClassConstFetch && $arg->value->class instanceof Node\Name) {
            $class = $this->resolved($arg->value->class);
        } elseif ($arg->value instanceof Node\Scalar\String_) {
            $class = ltrim($arg->value->value, '\\');
        } else {
            return null;
        }

        if ($this->resolved($extender->class) === 'Flarum\\Extend\\SimpleFlarumSearch') {
            return $class;
        }

        return [
            'Flarum\\Discussion\\Filter\\DiscussionFilterer' => 'Flarum\\Discussion\\Search\\DiscussionSearcher',
            'Flarum\\Post\\Filter\\PostFilterer' => 'Flarum\\Post\\Filter\\PostSearcher',
        ][$class] ?? str_replace('Filterer', 'Searcher', $class);
    }

    /**
     * Registers it once: 1.x registered a class that was both a gambit and a
     * filter with each extender.
     */
    protected function register(string $searcher, string $kind, Node\Expr $expr): void
    {
        if ($kind === 'fulltext') {
            $this->searchers[$searcher]['fulltext'] = $this->className($expr) ?? '';

            return;
        }

        $class = $this->className($expr);

        foreach ($this->searchers[$searcher][$kind] ?? [] as $registered) {
            if ($class !== null && $this->className($registered) === $class) {
                return;
            }
        }

        $this->searchers[$searcher][$kind][] = $expr;
    }

    /** The registered class, named as it is once a gambit is a filter. */
    protected function asFilter(Node\Expr $expr): Node\Expr
    {
        $rename = fn (string $name) => str_replace('Gambit', 'Filter', str_replace(['FilterGambit', 'GambitFilter'], 'Filter', $name));

        if ($expr instanceof Node\Expr\ClassConstFetch && $expr->class instanceof Node\Name) {
            $expr->class->name = $rename($expr->class->name);

            if ($resolved = $expr->class->getAttribute('resolvedName')) {
                $resolved->name = $rename($resolved->name);
            }
        } elseif ($expr instanceof Node\Scalar\String_) {
            $expr->value = $rename($expr->value);
        }

        return $expr;
    }

    /** The fully qualified class a registration names, if it names one. */
    protected function className(Node\Expr $expr): ?string
    {
        if ($expr instanceof Node\Expr\ClassConstFetch && $expr->class instanceof Node\Name) {
            return $this->resolved($expr->class);
        }

        if ($expr instanceof Node\Scalar\String_) {
            return ltrim($expr->value, '\\');
        }

        return null;
    }

    protected function resolved(Node\Name $name): string
    {
        return ltrim(($name->getAttribute('resolvedName') ?? $name)->toString(), '\\');
    }

    protected function shortName(string $class): string
    {
        $parts = explode('\\', $class);

        return end($parts);
    }
}
