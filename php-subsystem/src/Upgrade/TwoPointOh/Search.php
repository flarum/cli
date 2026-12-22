<?php

namespace Flarum\CliPhpSubsystem\Upgrade\TwoPointOh;

use Flarum\CliPhpSubsystem\CustomPrettyPrinter;
use Flarum\CliPhpSubsystem\ExtenderUtil;
use Flarum\CliPhpSubsystem\NodeUtil;
use Flarum\CliPhpSubsystem\NodeVisitors\AddExtender;
use Flarum\CliPhpSubsystem\NodeVisitors\ChangeSignatures;
use Flarum\CliPhpSubsystem\NodeVisitors\ReplaceUses;
use Flarum\CliPhpSubsystem\Upgrade\Replacement;
use Flarum\CliPhpSubsystem\Upgrade\ReplacementResult;
use PhpParser\Modifiers;
use PhpParser\Node;
use PhpParser\NodeTraverser;
use PhpParser\NodeVisitor;
use PhpParser\ParserFactory;

class Search extends Replacement
{
    protected $data = [];

    protected function operations(): array
    {
        return ['gambitToFilter', 'run', 'replaceNamespaces', 'changeSignatures', 'extenders', 'removeOldExtenders', 'nestedExtenders'];
    }

    function gambitToFilter(string $file, string $code, array $ast, array $data): ?ReplacementResult
    {
        $filterClasses = ! empty($data['filterClasses'])
            ? $data['filterClasses']
            : [];

        if (! in_array($file, $filterClasses)) {
            return null;
        }

        if (strpos($code, 'implements FilterInterface') !== false) {
            return null;
        }

        // The step collects the gambits of every file it has read so far: this
        // file's is the one it was found in. (Moved to the frontend, a gambit
        // leaves a gap in the list.)
        $gambit = current(array_filter($data['gambits'] ?? [], function ($gambit) use ($file) {
            return is_array($gambit) && in_array($file, [$gambit['file'] ?? null, $gambit['filterFile'] ?? null], true);
        }));

        $data['filterKey'] = $gambit['filterKey'] ?? '';

        $traverser = $this->traverser();

        $traverser->addVisitor(new NodeVisitor\NameResolver(null, [
            'replaceNodes' => false,
        ]));

        $traverser->addVisitor(new class ($data) extends \PhpParser\NodeVisitorAbstract {
            public $data = [];

            public function __construct($data)
            {
                $this->data = $data;
            }

            public function leaveNode(Node $node)
            {
                if ($node instanceof Node\Stmt\Namespace_) {
                    NodeUtil::addUsesToNamespace($node, [
                        'Flarum\\Search\\Filter\\FilterInterface',
                    ]);
                }

                if ($node instanceof Node\Stmt\Class_) {
                    $implementsFilterInterface = false;

                    foreach ($node->implements as $interface) {
                        if ($interface->name === 'FilterInterface') {
                            $implementsFilterInterface = true;
                        }
                    }

                    if (! $implementsFilterInterface) {
                        $node->implements[] = new Node\Name('FilterInterface', [
                            'resolvedName' => new Node\Name('Flarum\\Search\\Filter\\FilterInterface'),
                        ]);

                        $node->stmts[] = new Node\Stmt\ClassMethod('getFilterKey', [
                            'type' => Modifiers::PUBLIC,
                            'stmts' => [
                                new Node\Stmt\Return_(
                                    new Node\Scalar\String_($this->data['filterKey'])
                                ),
                            ],
                            'returnType' => new Node\Name('string'),
                        ]);
                    }
                }
            }
        });

        return new ReplacementResult($traverser->traverse($ast));
    }

    function run(string $file, string $code, array $ast, array $data): ?ReplacementResult
    {
        $traverser = $this->traverser();

        $traverser->addVisitor(new NodeVisitor\NameResolver(null, [
            'replaceNodes' => false,
        ]));

        if (strpos($file, 'Repository') !== false || strpos($code, ' extends AbstractSearcher') !== false) {
            ///**
            //     * Get a new query builder for the banned IP table.
            //     *
            //     * @return Builder
            //     */
            //    public function query()
            //    {
            //        return BannedIP::query();
            //    }
            // ------------------
            //public function __construct(array $filters, array $filterMutators, BannedIPRepository $bannedIPs)
            //    {
            //        parent::__construct($filters, $filterMutators);
            //
            //        $this->bannedIPs = $bannedIPs;
            //    }
            //
            //    protected function getQuery(User $actor): Builder
            //    {
            //        return $this->bannedIPs->query();
            //    }
            $traverser->addVisitor($collector = new class($file, $code) extends \PhpParser\NodeVisitorAbstract {
                public $data = [];
                protected $file;
                protected $code;
                protected $map = [];

                public function __construct($file, $code)
                {
                    $this->file = $file;
                    $this->code = $code;
                }

                public function enterNode(Node $node)
                {
                    $exploded = explode(DIRECTORY_SEPARATOR, $this->file);
                    $class = str_replace('.php', '', $exploded[count($exploded) - 1]);
                    preg_match('/namespace (.*);/', $this->code, $matches);
                    $namespace = $matches[1] ?? '';
                    $fqnClass = $namespace . '\\' . $class;

                    if (strpos($this->file, 'Repository') !== false) {
                        if ($node instanceof Node\Stmt\ClassMethod && $node->name->name === 'query') {
                            if (isset($node->stmts[0]) && $node->stmts[0] instanceof Node\Stmt\Return_) {
                                $expr = $node->stmts[0]->expr;

                                if ($expr instanceof Node\Expr\StaticCall) {
                                    $model = NodeUtil::className($expr->class);
                                    $this->data['repositories'][$class]['model'] = $model;
                                }
                            }
                        }
                    }

                    if (strpos($this->code, ' extends AbstractSearcher') !== false) {
                        // public function __construct(array $filters, array $filterMutators, BannedIPRepository $bannedIPs)
                        // we first need a map of properties to their types
                        if ($node instanceof Node\Stmt\ClassMethod && $node->name->name === '__construct') {
                            foreach ($node->params as $param) {
                                if ($param->type instanceof Node\Name && ! empty($param->type->getAttribute('resolvedName'))) {
                                    $this->map[$param->var->name] = $param->type->name;
                                }
                            }
                        }

                        if ($node instanceof Node\Stmt\ClassMethod && $node->name->name === 'getQuery') {
                            if (isset($node->stmts[0]) && $node->stmts[0] instanceof Node\Stmt\Return_) {
                                $expr = $node->stmts[0]->expr;

                                // return $this->bannedIPs->query();
                                // we need the repository class
                                if ($expr instanceof Node\Expr\MethodCall && $expr->var instanceof Node\Expr\PropertyFetch && isset($this->map[$expr->var->name->name])) {
                                    $this->data['searchers'][$fqnClass]['repository'] = $this->map[$expr->var->name->name];
                                } elseif ($expr instanceof Node\Expr\MethodCall && $expr->var instanceof Node\Expr\StaticCall) {
                                    $model = NodeUtil::className($expr->var->class);
                                    $this->data['searchers'][$fqnClass]['model'] = $model;
                                }
                            }
                        }
                    }
                }
            });
        }

        if (strpos($file, 'extend.php') !== false) {
            //// before
            //(new Extend\Filter(PostFilterer::class))
            //	->addFilter(PostTagFilter::class),
            //
            //(new Extend\Filter(DiscussionFilterer::class))
            //	->addFilter(TagFilterGambit::class)
            //	->addFilterMutator(HideHiddenTagsFromAllDiscussionsPage::class),
            //
            //(new Extend\SimpleFlarumSearch(DiscussionSearcher::class))
            //	->addGambit(TagFilterGambit::class),
            //
            //(new Extend\SimpleFlarumSearch(TagSearcher::class))
            //	->setFullTextGambit(FullTextGambit::class),
            //
            //// after
            //(new Extend\SearchDriver(DatabaseSearchDriver::class))
            //	->addFilter(PostSearcher::class, PostTagFilter::class)
            //	->addFilter(DiscussionSearcher::class, TagFilter::class)
            //	->addMutator(DiscussionSearcher::class, HideHiddenTagsFromAllDiscussionsPage::class)
            //	->addSearcher(Tag::class, TagSearcher::class)
            //	->setFulltext(TagSearcher::class, FulltextFilter::class),
            //
            // Only the extenders in the array the file returns are collected
            // here, for one SearchDriver extender in it: those in any other
            // array, such as a Conditional's, are replaced where they are, by
            // nestedExtenders(), so that they still only apply there.
            $traverser->addVisitor($visitor = new class extends \PhpParser\NodeVisitorAbstract {
                public SearchRegistrations $registrations;
                public SearchRegistrations $nested;
                /** @var Node\ArrayItem[] */
                public array $toDelete = [];
                /** @var array<int, true> The arrays the SearchDriver extender is added to, by where they start. */
                protected array $outermost = [];

                public function __construct()
                {
                    $this->registrations = new SearchRegistrations();
                    $this->nested = new SearchRegistrations();
                }

                public function beforeTraverse(array $nodes)
                {
                    foreach (AddExtender::outermostReturns($nodes) as $return) {
                        $this->outermost[$return->expr->getStartTokenPos()] = true;
                    }

                    return null;
                }

                public function leaveNode(Node $node)
                {
                    if (! $node instanceof Node\Expr\Array_) {
                        return null;
                    }

                    $outermost = isset($this->outermost[$node->getStartTokenPos()]);

                    foreach ($node->items as $item) {
                        if (! $item instanceof Node\ArrayItem) {
                            continue;
                        }

                        if ($outermost && $this->registrations->collect($item->value)) {
                            $this->toDelete[] = $item;
                        } elseif (! $outermost) {
                            $this->nested->collect($item->value);
                        }
                    }

                    return null;
                }
            });
        }

        $traverser->traverse($ast);

        if (isset($visitor)) {
            $this->data = [
                'to_delete' => $visitor->toDelete,
                'searchers' => $visitor->registrations->searchers(),
            ];
        }

        $collectorData = [];

        if (isset($collector)) {
            $collectorData = $collector->data;
        } elseif (isset($visitor)) {
            // The step reads which searcher a gambit's filter is registered
            // with, wherever it is registered.
            $collectorData = [
                'extendData' => $this->reportable(['searchers' => array_merge_recursive($visitor->nested->searchers(), $this->data['searchers'])]),
            ];
        }

        return new ReplacementResult($code, $collectorData);
    }

    /**
     * The searchers the extenders registered, with each filter and mutator by
     * the name it is written with, which is what the step reads. Not their
     * syntax trees: a fully qualified name's refers to itself, which can't be
     * encoded as JSON.
     */
    protected function reportable(array $data): array
    {
        $searchers = [];

        foreach ($data['searchers'] ?? [] as $searcher => $registered) {
            foreach (['filters', 'mutators'] as $kind) {
                if (! isset($registered[$kind])) {
                    continue;
                }

                $classes = [];

                foreach ($registered[$kind] as $expr) {
                    if ($expr instanceof Node\Scalar\String_) {
                        $classes[] = ['class' => ['name' => $expr->value]];
                    } elseif ($expr instanceof Node\Expr\ClassConstFetch && $expr->class instanceof Node\Name) {
                        $classes[] = ['class' => ['name' => $expr->class->name]];
                    }
                }

                $registered[$kind] = $classes;
            }

            $searchers[$searcher] = $registered;
        }

        return ['searchers' => $searchers];
    }

    function replaceNamespaces(string $file, string $code, array $ast, array $data): ?ReplacementResult
    {
        $traverser = $this->traverser();

        $traverser->addVisitor(new ReplaceUses(array_merge([
            [
                'from' => 'Flarum\\Search\\AbstractSearcher',
                'to' => 'Flarum\\Search\\Database\\AbstractSearcher',
            ],
            [
                'from' => 'Flarum\\Filter\\FilterState',
                'to' => 'Flarum\\Search\\SearchState',
            ],
            [
                'from' => 'Flarum\\Query',
                'to' => 'Flarum\\Search',
                'partial' => true,
            ],
            [
                'from' => 'Flarum\\Filter',
                'to' => 'Flarum\\Search\\Filter',
                'partial' => true,
            ],
            [
                'from' => 'Flarum\\Search\\QueryCriteria',
                'to' => 'Flarum\\Search\\SearchCriteria',
            ],
        ], $data['replacements'] ?? [])));

        return new ReplacementResult($traverser->traverse($ast));
    }

    function changeSignatures(string $file, string $code, array $ast, array $data): ?ReplacementResult
    {
        $traverser = $this->traverser();

        $traverser->addVisitor(new NodeVisitor\NameResolver(null, [
            'replaceNodes' => false,
        ]));

        $traverser->addVisitor(new ChangeSignatures([
            'Flarum\\Search\\Filter\\FilterInterface' => [
                'filter' => [
                    'visibility' => Modifiers::PUBLIC,
                    'params' => [
                        'state' => ['SearchState'],
                        'value' => ['array', 'string'],
                        'negate' => ['bool'],
                    ],
                    'return' => ['void'],
                ],
            ],
        ], function (Node $node) {
            // A filter's constrain() helper is its own, so its parameters are
            // left as they are, but for the query it is given: 2.0 makes that
            // an Eloquent builder.
            if (! $node instanceof Node\Stmt\ClassMethod || strtolower($node->name->name) !== 'constrain') {
                return;
            }

            foreach ($node->params as $param) {
                $nullable = $param->type instanceof Node\NullableType;
                $type = $nullable ? $param->type->type : $param->type;

                if (! $type instanceof Node\Name || ltrim(NodeUtil::className($type), '\\') !== 'Illuminate\\Database\\Query\\Builder') {
                    continue;
                }

                $eloquent = NodeUtil::makeType(['\\Illuminate\\Database\\Eloquent\\Builder']);

                if ($nullable) {
                    $param->type->type = $eloquent;
                } else {
                    $param->type = $eloquent;
                }
            }
        }));

        return new ReplacementResult($traverser->traverse($ast));
    }

    function extenders(string $file, string $code, array $ast, array $data): ?ReplacementResult
    {
        if (empty($this->data['searchers'])) {
            return null;
        }

        $extenderDef = [
            'extender' => SearchRegistrations::DRIVER,
            'methodCalls' => [],
        ];

        $collectedData = $data['collectedData'] ?? [];

        foreach (($collectedData['searchers'] ?? []) as $searcher => $data) {
            if (empty($data['repository']) && (empty($data['model']))) {
                continue;
            }

            $extenderDef['methodCalls'][] = [
                'methodName' => 'addSearcher',
                'args' => [
                    [
                        'type' => 'class_const',
                        'value' => $data['model'] ?? $collectedData['repositories'][$data['repository']]['model'],
                        'auxiliaryValue' => 'class',
                    ],
                    [
                        'type' => 'class_const',
                        'value' => $searcher,
                        'auxiliaryValue' => 'class',
                    ],
                ],
            ];
        }

        $extenderDef['methodCalls'] = array_merge($extenderDef['methodCalls'], SearchRegistrations::methodCalls($this->data['searchers']));

        return new ReplacementResult((new ExtenderUtil($code))->add($extenderDef)['code']);
    }

    function removeOldExtenders(string $file, string $code, array $ast, array $data): ?ReplacementResult
    {
        $traverser = $this->traverser();

        if (strpos($file, 'extend.php') !== false) {
            $traverser->addVisitor(new class ($this->data) extends \PhpParser\NodeVisitorAbstract {
                public $data = [
                    'to_delete' => [],
                ];

                public function __construct($data)
                {
                    $this->data = $data;
                }

                public function leaveNode(Node $node)
                {
                    if ($node instanceof Node\ArrayItem && count(array_filter($this->data['to_delete'], function (Node $item) use ($node) {
                        return $item->getStartTokenPos() === $node->getStartTokenPos();
                    })) === 1) {
                        return NodeVisitor::REMOVE_NODE;
                    }

                    return $node;
                }
            });
        }

        return new ReplacementResult($traverser->traverse($ast));
    }

    /**
     * Replaces the 1.x search extenders in any array but the one the file
     * returns, such as a Conditional's, with one SearchDriver extender in the
     * same array, so that what they register still only applies there.
     */
    function nestedExtenders(string $file, string $code, array $ast, array $data): ?ReplacementResult
    {
        if (strpos($file, 'extend.php') === false) {
            return null;
        }

        $parser = (new ParserFactory())->createForHostVersion();
        $oldAst = $parser->parse($code);
        $oldTokens = $parser->getTokens();

        $traverser = new NodeTraverser(new NodeVisitor\CloningVisitor());
        $traverser->addVisitor($resolver = new NodeVisitor\NameResolver(null, ['replaceNodes' => false]));
        $traverser->addVisitor($visitor = new class ($resolver) extends \PhpParser\NodeVisitorAbstract {
            public bool $changed = false;
            /** @var array<int, true> */
            protected array $outermost = [];

            public function __construct(protected NodeVisitor\NameResolver $resolver)
            {
            }

            public function beforeTraverse(array $nodes)
            {
                foreach (AddExtender::outermostReturns($nodes) as $return) {
                    $this->outermost[$return->expr->getStartTokenPos()] = true;
                }

                return null;
            }

            public function leaveNode(Node $node)
            {
                if (! $node instanceof Node\Expr\Array_ || isset($this->outermost[$node->getStartTokenPos()])) {
                    return null;
                }

                $registrations = new SearchRegistrations();
                $replaced = [];

                foreach ($node->items as $index => $item) {
                    if ($item instanceof Node\ArrayItem && $registrations->collect($item->value)) {
                        $replaced[] = $index;
                    }
                }

                if ($replaced === []) {
                    return null;
                }

                $extender = (new AddExtender([
                    'extender' => SearchRegistrations::DRIVER,
                    'methodCalls' => SearchRegistrations::methodCalls($registrations->searchers()),
                ], $this->resolver->getNameContext()))->build();

                // The first one's place takes the new extender; the rest go.
                $node->items[array_shift($replaced)]->value = $extender;

                foreach ($replaced as $index) {
                    unset($node->items[$index]);
                }

                $node->items = array_values($node->items);
                $this->changed = true;

                return $node;
            }
        });

        $newAst = $traverser->traverse($oldAst);

        if (! $visitor->changed) {
            return null;
        }

        $printer = new CustomPrettyPrinter([
            'shortArraySyntax' => true,
            'indent' => CustomPrettyPrinter::indentOf($code),
        ]);

        return new ReplacementResult($printer->printFormatPreserving($newAst, $oldAst, $oldTokens));
    }
}
