<?php

namespace Flarum\CliPhpSubsystem\Upgrade\TwoPointOne;

use Flarum\CliPhpSubsystem\NodeUtil;
use Flarum\CliPhpSubsystem\Upgrade\Replacement;
use Flarum\CliPhpSubsystem\Upgrade\ReplacementResult;
use PhpParser\Node;
use PhpParser\NodeVisitor;
use PhpParser\NodeVisitorAbstract;
use PhpParser\PrettyPrinter;

/**
 * Replaces the backend APIs Flarum 2.1 deprecates with the ones that do the
 * same, where nothing but the call changes.
 */
class Deprecations extends Replacement
{
    public const FRONTEND_SERVICE_PROVIDER = 'Flarum\\Frontend\\FrontendServiceProvider';
    public const DARK_BODY_BACKGROUND = 'Flarum\\Frontend\\DarkBodyBackground';

    protected function run(string $file, string $code, array $ast, array $data): ?ReplacementResult
    {
        $traverser = $this->traverser();

        $traverser->addVisitor(new NodeVisitor\NameResolver(null, [
            'replaceNodes' => false,
        ]));

        $namespaced = (bool) array_filter($ast, fn ($node) => $node instanceof Node\Stmt\Namespace_);

        $visitor = new class ($namespaced) extends NodeVisitorAbstract {
            /** @var array<int, true> The calls to markDirty() made from flushJs() and flushCss(). */
            public array $markedDirty = [];

            public bool $usesDarkBodyBackground = false;

            public bool $changed = false;

            public function __construct(private bool $namespaced)
            {
            }

            public function leaveNode(Node $node)
            {
                // RememberAccessToken::rememberCookieLifeTime() was always lifetime().
                if ($node instanceof Node\Expr\StaticCall && $this->named($node, 'rememberCookieLifeTime')) {
                    $node->name = new Node\Identifier('lifetime');
                    $this->changed = true;
                }

                // AssetManager::flushJs() and RecompileFrontendAssets::flushJs()
                // and flushCss() give way to markDirty(), which defers the
                // rebuild rather than deleting the compiled files.
                if (($node instanceof Node\Expr\MethodCall || $node instanceof Node\Expr\NullsafeMethodCall)
                    && ($this->named($node, 'flushJs') || $this->named($node, 'flushCss'))
                    && count($node->args) === 0) {
                    $node->name = new Node\Identifier('markDirty');
                    $this->markedDirty[spl_object_id($node)] = true;
                    $this->changed = true;
                }

                // FrontendServiceProvider::computeDarkBodyBg() moved to
                // DarkBodyBackground::cssColor().
                if ($node instanceof Node\Expr\StaticCall
                    && $node->class instanceof Node\Name
                    && $this->named($node, 'computeDarkBodyBg')
                    && NodeUtil::className($node->class) === Deprecations::FRONTEND_SERVICE_PROVIDER) {
                    $node->class = $node->class->isFullyQualified() || ! $this->namespaced
                        ? new Node\Name\FullyQualified(Deprecations::DARK_BODY_BACKGROUND)
                        : new Node\Name('DarkBodyBackground', ['resolvedName' => new Node\Name\FullyQualified(Deprecations::DARK_BODY_BACKGROUND)]);
                    $node->name = new Node\Identifier('cssColor');
                    $this->usesDarkBodyBackground = $this->usesDarkBodyBackground || ! $node->class->isFullyQualified();
                    $this->changed = true;
                }

                // Calling flushCss() and flushJs() one after the other would
                // now mark the assets dirty twice.
                if (property_exists($node, 'stmts') && is_array($node->stmts)) {
                    $this->dropRepeatedMarkDirty($node);
                }

                return null;
            }

            private function dropRepeatedMarkDirty(Node $node): void
            {
                $printer = new PrettyPrinter\Standard();
                $previous = null;

                foreach ($node->stmts as $index => $stmt) {
                    $call = $stmt instanceof Node\Stmt\Expression ? $stmt->expr : null;
                    $dirty = $call instanceof Node\Expr\MethodCall && $this->named($call, 'markDirty') ? $printer->prettyPrintExpr($call) : null;

                    if ($dirty !== null && $dirty === $previous && isset($this->markedDirty[spl_object_id($call)])) {
                        unset($node->stmts[$index]);
                        continue;
                    }

                    $previous = $dirty;
                }

                $node->stmts = array_values($node->stmts);
            }

            private function named(Node $call, string $name): bool
            {
                return $call->name instanceof Node\Identifier && $call->name->toLowerString() === strtolower($name);
            }
        };

        $traverser->addVisitor($visitor);

        $ast = $traverser->traverse($ast);

        if (! $visitor->changed) {
            return null;
        }

        if ($visitor->usesDarkBodyBackground) {
            $this->importDarkBodyBackground($ast);
        }

        return new ReplacementResult($ast);
    }

    /**
     * Import DarkBodyBackground, and drop the import of FrontendServiceProvider
     * when nothing else uses it.
     */
    private function importDarkBodyBackground(array $ast): void
    {
        foreach ($ast as $node) {
            if ($node instanceof Node\Stmt\Namespace_) {
                NodeUtil::addUsesToNamespace($node, [self::DARK_BODY_BACKGROUND]);
            }
        }

        NodeUtil::dropUnusedImport($ast, self::FRONTEND_SERVICE_PROVIDER);
    }
}
