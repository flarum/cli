<?php

namespace <%= classNamespace %>;

use Flarum\Foundation\AbstractServiceProvider;
use Illuminate\Contracts\Container\Container;

class <%= className %> extends AbstractServiceProvider
{
    public function register()
    {
        // See https://docs.flarum.org/extend/service-provider/#custom-service-providers for more information.
    }

    public function boot(Container $container)
    {
        // ...
    }
}
