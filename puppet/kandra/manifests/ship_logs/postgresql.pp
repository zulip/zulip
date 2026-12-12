# @summary Uploads the PostgreSQL logs, for loading into Loki
#
class kandra::ship_logs::postgresql {
  include kandra::ship_logs
  include zulip::postgresql_base

  if $kandra::ship_logs::s3_bucket != '' {
    concat::fragment { 'vector_ship_logs_postgresql':
      target  => $kandra::vector::conf,
      order   => '50',
      content => template('kandra/vector_ship_logs_postgresql.toml.template.erb'),
    }

    # Vector runs as the zulip user.  PostgreSQL makes its log files
    # readable only by the postgres user by default.  This makes new
    # log files readable by the postgres group, and adds the zulip
    # user to that group.  PostgreSQL uses log_file_mode after its
    # next reload.
    file { "${zulip::postgresql_base::postgresql_confdir}/conf.d/kandra-logging.conf":
      ensure  => file,
      require => Package[$zulip::postgresql_base::postgresql],
      owner   => 'postgres',
      group   => 'postgres',
      mode    => '0644',
      content => "log_file_mode = 0640\n",
    }
    # The package creates the postgres group
    User <| title == zulip |> {
      groups  +> 'postgres',
      require +> Package[$zulip::postgresql_base::postgresql],
    }
  }
}
