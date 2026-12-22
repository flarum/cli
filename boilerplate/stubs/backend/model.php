<?php

namespace <%= classNamespace %>;

use Flarum\Database\AbstractModel;
use Flarum\Database\ScopeVisibilityTrait;
use Flarum\Foundation\EventGeneratorTrait;
use Illuminate\Database\Eloquent\Factories\HasFactory;

class <%= className %> extends AbstractModel
{
    use HasFactory;

    // See https://docs.flarum.org/extend/models/#backend-models for more information.
    <% if (tableName) { %>
    protected $table = '<%= tableName %>';<% } %>
}
