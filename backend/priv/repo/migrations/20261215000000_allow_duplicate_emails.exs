defmodule Grange.Repo.Migrations.AllowDuplicateEmails do
  @moduledoc false

  use Ecto.Migration

  def change do
    drop(unique_index(:users, [:email], name: :users_email_index))
    create(index(:users, [:email], name: :users_email_index))
  end
end
